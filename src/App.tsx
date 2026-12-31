import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  Code2,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  Play,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AnalyticsGranularity,
  AnalyticsRange,
  ExecutionSummary,
  NavSection,
  OverviewStatsDTO,
  WorkflowSummary,
} from './shared/types.ts';
import { apiFetch, auth, logOut, signInWithGoogle } from './lib/firebase.ts';
import { formatRelativeTime } from './lib/format.ts';
import { BrandMark } from './components/BrandMark.tsx';
import { RunDemoModal } from './components/RunDemoModal.tsx';
import { OverviewView } from './views/OverviewView.tsx';
import { WorkflowExplorerView } from './views/WorkflowExplorerView.tsx';
import { ExecutionInspectorView } from './views/ExecutionInspectorView.tsx';
import { AgentExplorerView } from './views/AgentExplorerView.tsx';
import { ToolActivityView } from './views/ToolActivityView.tsx';
import { IntegrityVerificationView } from './views/IntegrityVerificationView.tsx';
import { AnomalyCenterView } from './views/AnomalyCenterView.tsx';
import { DeveloperIntegrationView } from './views/DeveloperIntegrationView.tsx';
import { SettingsView } from './views/SettingsView.tsx';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'workflows', label: 'Workflow Explorer', icon: Workflow },
  { id: 'inspector', label: 'Execution Inspector', icon: GitBranch },
  { id: 'agents', label: 'Agent Explorer', icon: Bot },
  { id: 'tools', label: 'Tool Activity', icon: Wrench },
  { id: 'integrity', label: 'Integrity Verification', icon: ShieldCheck },
  { id: 'anomalies', label: 'Anomaly Center', icon: AlertTriangle },
  { id: 'integration', label: 'Developer Integration', icon: Code2 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [demoModalOpen, setDemoModalOpen] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);

  const [range, setRange] = useState<AnalyticsRange>('7d');
  const [granularity, setGranularity] = useState<AnalyticsGranularity>('daily');
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const [overview, setOverview] = useState<OverviewStatsDTO | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [executions, setExecutions] = useState<ExecutionSummary[]>([]);
  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast((curr) => (curr === text ? null : curr)), 4000);
  }, []);

  const loadCoreData = useCallback(async () => {
    setError(null);
    try {
      const [ovRes, wfRes, exRes] = await Promise.all([
        apiFetch(`/api/v1/overview?range=${encodeURIComponent(range)}&granularity=${encodeURIComponent(granularity)}`),
        apiFetch('/api/v1/workflows'),
        apiFetch('/api/v1/executions'),
      ]);
      const [ovData, wfData, exData] = await Promise.all([
        ovRes.json(),
        wfRes.json(),
        exRes.json(),
      ]);
      if (!ovRes.ok) throw new Error(ovData.error || 'Failed to load ProofFlow overview.');
      setOverview(ovData);
      if (wfRes.ok) setWorkflows(wfData.workflows ?? []);
      if (exRes.ok) {
        const list = (exData.executions ?? []) as ExecutionSummary[];
        setExecutions(list);
        setSelectedExecutionId((curr) => {
          if (curr && list.some((e) => e.executionId === curr)) return curr;
          return list[0]?.executionId ?? null;
        });
      }
      setRefreshToken((t) => t + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach ProofFlow backend.');
    } finally {
      setLoading(false);
    }
  }, [range, granularity]);

  useEffect(() => {
    loadCoreData();
  }, [loadCoreData]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
    });
    return unsub;
  }, []);

  const wsRef = useRef<WebSocket | null>(null);
  const subscribedExecRef = useRef<string | null>(null);
  const selectedExecRef = useRef<string | null>(selectedExecutionId);
  const loadCoreDataRef = useRef(loadCoreData);

  useEffect(() => {
    selectedExecRef.current = selectedExecutionId;
  }, [selectedExecutionId]);

  useEffect(() => {
    loadCoreDataRef.current = loadCoreData;
  }, [loadCoreData]);

  // Authenticated real-time WebSocket stream using short-lived single-use ticket
  useEffect(() => {
    if (!firebaseUser) {
      wsRef.current?.close();
      wsRef.current = null;
      subscribedExecRef.current = null;
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = async () => {
      if (cancelled) return;
      try {
        const ticketRes = await apiFetch('/api/v1/ws-ticket', { method: 'POST' });
        if (!ticketRes.ok) {
          throw new Error('Ticket request failed');
        }
        const ticketData = (await ticketRes.json()) as {
          ticket?: string;
          subprotocol?: string;
        };
        if (cancelled || !ticketData.ticket) return;

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}/ws`;
        const subprotocol = ticketData.subprotocol || 'proofflow-v1';

        socket = new WebSocket(wsUrl, [subprotocol, `pf-ticket-${ticketData.ticket}`]);
        wsRef.current = socket;

        socket.onopen = () => {
          attempt = 0;
          setWsConnected(true);
          const activeId = selectedExecRef.current;
          if (activeId && socket?.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'subscribe', executionId: activeId }));
            subscribedExecRef.current = activeId;
          }
        };

        socket.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (
              msg.type === 'execution_completed' ||
              msg.type === 'execution_started' ||
              msg.type === 'execution_event' ||
              msg.type === 'agent_handoff' ||
              msg.type === 'execution_finalized' ||
              msg.type === 'execution_failed' ||
              msg.type === 'execution_tampered_demo' ||
              msg.type === 'integrity_verified' ||
              msg.type === 'anomaly_updated' ||
              msg.type === 'workflow_created'
            ) {
              loadCoreDataRef.current();
              if (msg.type === 'execution_failed' && msg.payload?.executionId) {
                showToast(`Execution ${msg.payload.executionId} reported a failure or interruption.`);
              } else if (msg.type === 'execution_finalized' && msg.payload?.executionId) {
                showToast(`Execution ${msg.payload.executionId} finalized with Ed25519 signature.`);
              }
            }
          } catch {
            // ignore malformed messages
          }
        };

        const scheduleReconnect = () => {
          setWsConnected(false);
          if (wsRef.current === socket) wsRef.current = null;
          subscribedExecRef.current = null;
          if (cancelled) return;
          const delay = Math.min(1000 * 2 ** attempt, 15_000);
          attempt += 1;
          reconnectTimer = setTimeout(() => {
            void connect();
          }, delay);
        };

        socket.onclose = scheduleReconnect;
        socket.onerror = () => {
          setWsConnected(false);
        };
      } catch {
        setWsConnected(false);
        if (!cancelled) {
          const delay = Math.min(2000 * 2 ** attempt, 15_000);
          attempt += 1;
          reconnectTimer = setTimeout(() => {
            void connect();
          }, delay);
        }
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
      wsRef.current = null;
      subscribedExecRef.current = null;
    };
  }, [firebaseUser]);

  // Incrementally switch execution subscriptions over the existing socket
  useEffect(() => {
    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const prev = subscribedExecRef.current;
    if (prev && prev !== selectedExecutionId) {
      socket.send(JSON.stringify({ type: 'unsubscribe', executionId: prev }));
      subscribedExecRef.current = null;
    }
    if (selectedExecutionId && selectedExecutionId !== prev) {
      socket.send(JSON.stringify({ type: 'subscribe', executionId: selectedExecutionId }));
      subscribedExecRef.current = selectedExecutionId;
    }
  }, [selectedExecutionId, wsConnected]);

  function handleRangeChange(nextRange: AnalyticsRange) {
    setRange(nextRange);
    if (nextRange === '24h') setGranularity('hourly');
    else if (nextRange === '30d' && granularity === 'hourly') setGranularity('weekly');
    else if (nextRange === '7d' && granularity === 'hourly') setGranularity('daily');
  }

  function handleInspectExecution(executionId: string) {
    setSelectedExecutionId(executionId);
    setActiveNav('inspector');
    setMobileMenuOpen(false);
    setNotifOpen(false);
  }

  function handleVerifyExecution(executionId: string) {
    setSelectedExecutionId(executionId);
    setActiveNav('integrity');
    setMobileMenuOpen(false);
    setNotifOpen(false);
  }

  function handleDemoCompleted(executionId: string, wasTampered: boolean) {
    setSelectedExecutionId(executionId);
    loadCoreData();
    if (wasTampered) {
      setActiveNav('integrity');
      showToast(`Demo trace ${executionId} created with simulated modification. Ready to verify.`);
    } else {
      setActiveNav('inspector');
      showToast(`Verified demo trace ${executionId} recorded in PostgreSQL.`);
    }
  }

  const activeNavMeta = NAV_ITEMS.find((i) => i.id === activeNav) ?? NAV_ITEMS[0];
  const openSecurityCount = overview?.openCriticalAnomalies ?? 0;
  const userInitial = (firebaseUser?.displayName || firebaseUser?.email || 'P').charAt(0).toUpperCase();

  const SidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-[#E5EAF1]">
      <div className="px-5 h-16 flex items-center gap-3 border-b border-[#E5EAF1] shrink-0">
        <BrandMark className="h-7 w-7 shrink-0" />
        <div className="min-w-0">
          <div className="text-base font-semibold tracking-tight text-[#172033] leading-tight font-display">
            ProofFlow
          </div>
          <div className="text-[11px] text-[#64748B] truncate">Verifiable AI Infrastructure</div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveNav(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-teal-50 text-[#0F766E] border border-teal-100'
                  : 'text-[#475569] border border-transparent hover:text-[#172033] hover:bg-slate-50'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${isActive ? 'text-[#0D9488]' : 'text-[#0D9488]/75'}`}
                aria-hidden="true"
              />
              <span className="truncate">{item.label}</span>
              {item.id === 'anomalies' && openSecurityCount > 0 && (
                <span className="ml-auto font-mono text-[10px] font-semibold text-[#DC2626] bg-red-50 border border-red-200 rounded-md px-1.5 py-0.5 tabular-nums">
                  {openSecurityCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-3.5 border-t border-[#E5EAF1] text-[11px] text-[#64748B] space-y-1.5 bg-[#FAFCFF]">
        <div className="flex items-center gap-2 text-[#475569] font-medium">
          <Activity className={`h-3.5 w-3.5 ${wsConnected ? 'text-[#0D9488]' : 'text-[#94A3B8]'}`} />
          <span>
            {wsConnected
              ? 'Live stream connected'
              : firebaseUser
                ? 'Stream reconnecting'
                : 'Sign in for live stream'}
          </span>
        </div>
        <p className="text-[11px] text-[#94A3B8] leading-snug">
          Every AI Action. Every Decision. Verifiably Recorded.
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F7FB] text-[#172033] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[252px] shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[260px] h-full relative z-10 shadow-xl">{SidebarContent}</div>
          <button
            type="button"
            aria-label="Close navigation menu"
            className="flex-1 bg-[#172033]/35 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMobileMenuOpen(false)}
            className="absolute top-4 left-[268px] p-2 rounded-lg bg-white border border-[#E5EAF1] text-[#172033] shadow-sm z-20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar with Search, Notifications, User Profile Dropdown & Run Demo */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 bg-white/95 backdrop-blur border-b border-[#E5EAF1] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-[#64748B] hover:bg-slate-100 hover:text-[#172033]"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="text-[#64748B] whitespace-nowrap">ProofFlow</span>
              <span className="text-[#CBD5E1]" aria-hidden="true">/</span>
              <span className="text-[#172033] font-semibold truncate">{activeNavMeta.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Global Search Toggle / Input */}
            {searchOpen ? (
              <div className="flex items-center gap-1.5 rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] focus-within:border-[#0D9488] px-2.5 py-1.5 transition-colors">
                <Search className="h-3.5 w-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
                <input
                  type="search"
                  autoFocus
                  value={globalSearch}
                  onChange={(e) => {
                    setGlobalSearch(e.target.value);
                    if (activeNav !== 'overview') setActiveNav('overview');
                  }}
                  placeholder="Search executions..."
                  className="w-36 sm:w-48 bg-transparent text-xs text-[#172033] placeholder-[#94A3B8] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    setGlobalSearch('');
                  }}
                  aria-label="Clear and close search"
                  className="text-[#94A3B8] hover:text-[#172033]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Search executions"
                className="p-2 rounded-xl text-[#64748B] bg-white border border-[#E5EAF1] hover:text-[#172033] hover:bg-slate-50 transition-colors"
              >
                <Search className="h-4 w-4" />
              </button>
            )}

            {/* Security Notifications Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                aria-label="Security notifications"
                className="relative p-2 rounded-xl text-[#64748B] bg-white border border-[#E5EAF1] hover:text-[#172033] hover:bg-slate-50 transition-colors"
              >
                <Bell className="h-4 w-4" />
                {openSecurityCount > 0 && (
                  <span className="absolute -top-1 -right-1 h-4 min-w-[16px] px-1 rounded-full bg-[#EF4444] text-[10px] font-mono font-semibold text-white flex items-center justify-center">
                    {openSecurityCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Close notifications"
                    className="fixed inset-0 z-20 cursor-default"
                    onClick={() => setNotifOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 z-30 rounded-2xl bg-white border border-[#E5EAF1] shadow-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#E5EAF1] flex items-center justify-between bg-[#F8FAFC]">
                      <span className="text-xs font-semibold text-[#172033]">Security Notifications</span>
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          setActiveNav('anomalies');
                        }}
                        className="text-[11px] font-medium text-[#0D9488] hover:text-[#0F766E] hover:underline"
                      >
                        View all
                      </button>
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-[#E5EAF1]">
                      {(overview?.securityEvents ?? []).length === 0 ? (
                        <p className="p-5 text-center text-xs text-[#64748B]">
                          No recent security notifications.
                        </p>
                      ) : (
                        (overview?.securityEvents ?? []).slice(0, 6).map((ev) => (
                          <button
                            key={`${ev.kind}-${ev.id}`}
                            type="button"
                            onClick={() => {
                              if (ev.executionId) {
                                if (ev.kind === 'verified' || ev.kind === 'integrity_mismatch') {
                                  handleVerifyExecution(ev.executionId);
                                } else {
                                  handleInspectExecution(ev.executionId);
                                }
                              } else {
                                setNotifOpen(false);
                                setActiveNav('anomalies');
                              }
                            }}
                            className="w-full px-4 py-3 text-left hover:bg-[#F8FAFC] transition-colors flex items-start gap-2.5"
                          >
                            {ev.severity === 'verified' ? (
                              <ShieldCheck className="h-4 w-4 text-[#16A34A] shrink-0 mt-0.5" />
                            ) : (
                              <ShieldAlert
                                className={`h-4 w-4 shrink-0 mt-0.5 ${
                                  ev.severity === 'critical' ? 'text-[#EF4444]' : 'text-[#F59E0B]'
                                }`}
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-semibold text-[#172033] truncate">{ev.title}</span>
                                <span className="text-[10px] font-mono text-[#94A3B8] shrink-0">
                                  {formatRelativeTime(ev.timestamp)}
                                </span>
                              </div>
                              <p className="mt-0.5 text-[11px] text-[#64748B] line-clamp-2">
                                {ev.description}
                              </p>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Run Demo Primary Action */}
            <button
              type="button"
              onClick={() => setDemoModalOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0D9488] rounded-xl hover:bg-[#0F766E] transition-colors whitespace-nowrap shrink-0 shadow-xs"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Run Demo</span>
            </button>

            {/* User Profile Avatar & Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                aria-label="User profile menu"
                className="flex items-center gap-2 rounded-xl bg-white border border-[#E5EAF1] hover:bg-slate-50 p-1 pr-2.5 transition-colors"
              >
                <div className="h-7 w-7 rounded-lg bg-[#0D9488] text-xs font-semibold text-white flex items-center justify-center shrink-0">
                  {userInitial}
                </div>
                <span className="hidden md:inline text-xs font-medium text-[#172033] max-w-[120px] truncate">
                  {firebaseUser ? firebaseUser.displayName || firebaseUser.email : 'Guest'}
                </span>
              </button>

              {profileOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Close profile menu"
                    className="fixed inset-0 z-20 cursor-default"
                    onClick={() => setProfileOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 w-56 z-30 rounded-xl bg-white border border-[#E5EAF1] py-1.5 text-xs shadow-xl">
                    <div className="px-3.5 py-2 border-b border-[#E5EAF1]">
                      <div className="font-semibold text-[#172033] truncate">
                        {firebaseUser ? firebaseUser.displayName || 'Developer' : 'Guest Viewer'}
                      </div>
                      <div className="text-[11px] text-[#64748B] truncate">
                        {firebaseUser ? firebaseUser.email : 'Sign in for API keys & settings'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setActiveNav('settings');
                      }}
                      className="w-full px-3.5 py-2 text-left text-[#172033] hover:bg-[#F8FAFC] flex items-center gap-2"
                    >
                      <Settings className="h-3.5 w-3.5 text-[#64748B]" />
                      <span>Settings & API Keys</span>
                    </button>
                    {firebaseUser ? (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          logOut();
                        }}
                        className="w-full px-3.5 py-2 text-left text-[#DC2626] hover:bg-red-50 flex items-center gap-2"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign out</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          signInWithGoogle().catch(() => setActiveNav('settings'));
                        }}
                        className="w-full px-3.5 py-2 text-left font-medium text-[#0D9488] hover:bg-teal-50 flex items-center gap-2"
                      >
                        <span>Sign in with Google</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Inline Notification Toast */}
        {toast && (
          <div className="mx-4 sm:mx-6 lg:mx-8 mt-4 rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5 flex items-center justify-between gap-3 text-xs font-medium text-[#0F766E]">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-[#0D9488] hover:text-[#0F766E]"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1520px] w-full mx-auto">
          {activeNav === 'overview' && (
            <OverviewView
              data={overview}
              allExecutions={executions}
              loading={loading}
              error={error}
              range={range}
              granularity={granularity}
              globalSearch={globalSearch}
              onRangeChange={handleRangeChange}
              onGranularityChange={setGranularity}
              onRefresh={loadCoreData}
              onNavigate={setActiveNav}
              onInspectExecution={handleInspectExecution}
              onVerifyExecution={handleVerifyExecution}
              onOpenDemoModal={() => setDemoModalOpen(true)}
            />
          )}

          {activeNav === 'workflows' && (
            <WorkflowExplorerView
              workflows={workflows}
              loading={loading}
              error={error}
              onRefresh={loadCoreData}
              onInspectExecution={handleInspectExecution}
            />
          )}

          {activeNav === 'inspector' && (
            <ExecutionInspectorView
              executions={executions}
              selectedExecutionId={selectedExecutionId}
              onSelectExecution={setSelectedExecutionId}
              onOpenIntegrity={handleVerifyExecution}
              onOpenDemoModal={() => setDemoModalOpen(true)}
              refreshToken={refreshToken}
            />
          )}

          {activeNav === 'agents' && <AgentExplorerView refreshToken={refreshToken} />}

          {activeNav === 'tools' && (
            <ToolActivityView
              onInspectExecution={handleInspectExecution}
              refreshToken={refreshToken}
            />
          )}

          {activeNav === 'integrity' && (
            <IntegrityVerificationView
              executions={executions}
              selectedExecutionId={selectedExecutionId}
              onSelectExecution={setSelectedExecutionId}
              onDataChanged={loadCoreData}
              onInspectExecution={handleInspectExecution}
            />
          )}

          {activeNav === 'anomalies' && (
            <AnomalyCenterView
              onInspectExecution={handleInspectExecution}
              onVerifyExecution={handleVerifyExecution}
              onDataChanged={loadCoreData}
              refreshToken={refreshToken}
            />
          )}

          {activeNav === 'integration' && (
            <DeveloperIntegrationView onOpenSettings={() => setActiveNav('settings')} />
          )}

          {activeNav === 'settings' && <SettingsView firebaseUser={firebaseUser} />}
        </main>
      </div>

      <RunDemoModal
        open={demoModalOpen}
        onClose={() => setDemoModalOpen(false)}
        onCompleted={handleDemoCompleted}
      />
    </div>
  );
}
