import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  Award,
  BarChart3,
  Bell,
  Bot,
  Code2,
  FileBadge2,
  FlaskConical,
  GitBranch,
  GitCompareArrows,
  History,
  Home,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  ScrollText,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Workflow,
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
import { buildWsUrl, parseJsonResponse } from './lib/api-response.ts';
import { formatRelativeTime } from './lib/format.ts';
import { BrandMark } from './components/BrandMark.tsx';
import { RunDemoModal } from './components/RunDemoModal.tsx';
import { CommandPalette, type PaletteNavItem } from './components/ui/CommandPalette.tsx';
import { ToastStack, type ToastItem } from './components/ui/ToastStack.tsx';
import { ThemeSwitcher } from './components/ui/ThemeSwitcher.tsx';
import { LandingView } from './views/LandingView.tsx';
import { OverviewView } from './views/OverviewView.tsx';
import { WorkflowExplorerView } from './views/WorkflowExplorerView.tsx';
import { ExecutionInspectorView } from './views/ExecutionInspectorView.tsx';
import { AgentExplorerView } from './views/AgentExplorerView.tsx';
import { ToolActivityView } from './views/ToolActivityView.tsx';
import { IntegrityVerificationView } from './views/IntegrityVerificationView.tsx';
import { AnomalyCenterView } from './views/AnomalyCenterView.tsx';
import { DeveloperIntegrationView } from './views/DeveloperIntegrationView.tsx';
import { SettingsView } from './views/SettingsView.tsx';
import { TimeMachineView } from './views/TimeMachineView.tsx';
import { TrustCenterView } from './views/TrustCenterView.tsx';
import { ProofPassportView } from './views/ProofPassportView.tsx';
import { IncidentInvestigationView } from './views/IncidentInvestigationView.tsx';
import { WorkflowComparisonView } from './views/WorkflowComparisonView.tsx';
import { TamperLabView } from './views/TamperLabView.tsx';
import { IrysShowcaseView } from './views/IrysShowcaseView.tsx';
import { PublicProofView } from './views/PublicProofView.tsx';
import { HackathonDemoView } from './views/HackathonDemoView.tsx';

interface NavEntry {
  id: NavSection;
  label: string;
  icon: typeof LayoutDashboard;
  shortcut?: string;
}

interface NavGroup {
  label: string;
  items: NavEntry[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { id: 'overview', label: 'Dashboard', icon: LayoutDashboard, shortcut: 'G D' },
      { id: 'workflows', label: 'Workflows', icon: Workflow, shortcut: 'G W' },
      { id: 'inspector', label: 'Intelligence Graph', icon: GitBranch, shortcut: 'G G' },
      { id: 'agents', label: 'Agents', icon: Bot },
      { id: 'tools', label: 'Analytics', icon: BarChart3 },
    ],
  },
  {
    label: 'Verification',
    items: [
      { id: 'trust', label: 'Trust Center', icon: Award },
      { id: 'passport', label: 'Proof Passports', icon: FileBadge2, shortcut: 'G P' },
      { id: 'timemachine', label: 'Execution Time Machine', icon: History, shortcut: 'G T' },
      { id: 'investigations', label: 'Incident Investigation', icon: ShieldAlert, shortcut: 'G I' },
      { id: 'anomalies', label: 'Anomaly Alerts', icon: Activity },
    ],
  },
  {
    label: 'Developer Tools',
    items: [
      { id: 'tamperlab', label: 'Tamper Detection Lab', icon: FlaskConical, shortcut: 'G L' },
      { id: 'compare', label: 'Workflow Comparison', icon: GitCompareArrows },
      { id: 'irys', label: 'Irys Integration', icon: Layers },
      { id: 'integration', label: 'API & SDK Docs', icon: Code2 },
    ],
  },
  {
    label: 'Management',
    items: [
      { id: 'integrity', label: 'Audit Logs', icon: ScrollText },
      { id: 'settings', label: 'Settings & API Keys', icon: KeyRound, shortcut: 'G S' },
    ],
  },
];

const ALL_NAV_ITEMS: PaletteNavItem[] = NAV_GROUPS.flatMap((group) =>
  group.items.map((item) => ({
    id: item.id,
    label: item.label,
    group: group.label,
    shortcut: item.shortcut,
  })),
);

type WorkspaceScope = 'all' | 'demo' | 'live';

export default function App() {
  const [showHackathonDemo, setShowHackathonDemo] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname === '/demo' || window.location.pathname === '/demo/';
  });

  const [showLanding, setShowLanding] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (window.location.pathname === '/demo' || window.location.pathname === '/demo/') return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('proof')) return false;
    if (params.get('app') === '1' || params.get('section')) return false;
    return true;
  });

  const [activeNav, setActiveNav] = useState<NavSection>(() => {
    if (typeof window === 'undefined') return 'overview';
    const section = new URLSearchParams(window.location.search).get('section') as NavSection | null;
    if (section && ALL_NAV_ITEMS.some((i) => i.id === section)) return section;
    return 'overview';
  });

  const [publicProofShareId, setPublicProofShareId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('proof');
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [demoModalOpen, setDemoModalOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [workspaceScope, setWorkspaceScope] = useState<WorkspaceScope>('all');

  const [range, setRange] = useState<AnalyticsRange>('7d');
  const [granularity, setGranularity] = useState<AnalyticsGranularity>('daily');
  const [globalSearch, setGlobalSearch] = useState('');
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
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback((text: string, tone: ToastItem['tone'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadCoreData = useCallback(async () => {
    setError(null);
    try {
      const [ovRes, wfRes, exRes] = await Promise.all([
        apiFetch(
          `/api/v1/overview?range=${encodeURIComponent(range)}&granularity=${encodeURIComponent(granularity)}`,
        ),
        apiFetch('/api/v1/workflows'),
        apiFetch('/api/v1/executions'),
      ]);
      const ovData = await parseJsonResponse<OverviewStatsDTO>(
        ovRes,
        'Failed to load ProofFlow overview',
      );
      setOverview(ovData);

      if (wfRes.ok) {
        const wfData = await parseJsonResponse<{ workflows?: WorkflowSummary[] }>(
          wfRes,
          'Failed to load workflows',
        );
        setWorkflows(wfData.workflows ?? []);
      }

      if (exRes.ok) {
        const exData = await parseJsonResponse<{ executions?: ExecutionSummary[] }>(
          exRes,
          'Failed to load executions',
        );
        const list = exData.executions ?? [];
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
    void loadCoreData();
  }, [loadCoreData]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
    });
    return unsub;
  }, []);

  // Sync /demo History API route on browser back/forward
  useEffect(() => {
    const onPopState = () => {
      const isDemoRoute =
        window.location.pathname === '/demo' || window.location.pathname === '/demo/';
      setShowHackathonDemo(isDemoRoute);
      if (isDemoRoute) setShowLanding(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Global keyboard shortcuts: Cmd/Ctrl+K palette, [ toggle sidebar, g+<key> navigation
  useEffect(() => {
    if (showLanding || publicProofShareId || showHackathonDemo) return;
    let gPending = false;
    let gTimer: ReturnType<typeof setTimeout> | null = null;

    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }

      if (inInput || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '[') {
        e.preventDefault();
        setSidebarCollapsed((c) => !c);
        return;
      }

      if (gPending) {
        const key = e.key.toLowerCase();
        gPending = false;
        if (gTimer) clearTimeout(gTimer);
        const navMap: Record<string, NavSection> = {
          d: 'overview',
          w: 'workflows',
          g: 'inspector',
          t: 'timemachine',
          p: 'passport',
          i: 'investigations',
          l: 'tamperlab',
          s: 'settings',
        };
        if (navMap[key]) {
          e.preventDefault();
          setActiveNav(navMap[key]);
        }
        return;
      }

      if (e.key.toLowerCase() === 'g') {
        gPending = true;
        gTimer = setTimeout(() => {
          gPending = false;
        }, 900);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (gTimer) clearTimeout(gTimer);
    };
  }, [showLanding, publicProofShareId, showHackathonDemo]);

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
        const ticketData = await parseJsonResponse<{
          ticket?: string;
          subprotocol?: string;
        }>(ticketRes, 'WebSocket ticket request failed');
        if (cancelled || !ticketData.ticket) return;

        const wsUrl = buildWsUrl('/ws');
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
              void loadCoreDataRef.current();
              if (msg.type === 'execution_failed' && msg.payload?.executionId) {
                showToast(`Execution ${msg.payload.executionId} reported a failure.`, 'error');
              } else if (msg.type === 'execution_finalized' && msg.payload?.executionId) {
                showToast(`Execution ${msg.payload.executionId} finalized with Ed25519 signature.`, 'success');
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
        socket.onerror = () => setWsConnected(false);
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
  }, [firebaseUser, showToast]);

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

  const scopedExecutions = useMemo(() => {
    if (workspaceScope === 'demo') return executions.filter((e) => e.isDemo);
    if (workspaceScope === 'live') return executions.filter((e) => !e.isDemo);
    return executions;
  }, [executions, workspaceScope]);

  const scopedWorkflows = useMemo(() => {
    if (workspaceScope === 'demo') return workflows.filter((w) => w.isDemo);
    if (workspaceScope === 'live') return workflows.filter((w) => !w.isDemo);
    return workflows;
  }, [workflows, workspaceScope]);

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
    void loadCoreData();
    if (wasTampered) {
      setActiveNav('integrity');
      showToast(
        `Demo trace ${executionId} created with simulated modification. Ready to verify.`,
        'info',
      );
    } else {
      setActiveNav('inspector');
      showToast(`Verified demo trace ${executionId} recorded.`, 'success');
    }
  }

  const activeNavMeta = ALL_NAV_ITEMS.find((i) => i.id === activeNav) ?? ALL_NAV_ITEMS[0];
  const openSecurityCount = overview?.openCriticalAnomalies ?? 0;
  const userInitial = (firebaseUser?.displayName || firebaseUser?.email || 'P').charAt(0).toUpperCase();

  const openHackathonDemo = useCallback(() => {
    setShowHackathonDemo(true);
    setShowLanding(false);
    setMobileMenuOpen(false);
    setNotifOpen(false);
    setProfileOpen(false);
    if (typeof window !== 'undefined' && window.location.pathname !== '/demo') {
      window.history.pushState({ demo: true }, '', '/demo');
    }
  }, []);

  const exitHackathonDemo = useCallback(
    (targetSection?: NavSection) => {
      setShowHackathonDemo(false);
      setShowLanding(false);
      if (targetSection) setActiveNav(targetSection);
      if (typeof window !== 'undefined') {
        const nextUrl = targetSection ? `/?app=1&section=${targetSection}` : '/?app=1';
        window.history.pushState({ app: true }, '', nextUrl);
      }
      void loadCoreData();
    },
    [loadCoreData],
  );

  if (publicProofShareId) {
    return (
      <PublicProofView
        shareId={publicProofShareId}
        onBack={() => {
          setPublicProofShareId(null);
          setShowLanding(false);
          if (typeof window !== 'undefined') {
            const url = new URL(window.location.href);
            url.searchParams.delete('proof');
            window.history.replaceState({}, '', url.toString());
          }
        }}
      />
    );
  }

  if (showHackathonDemo) {
    return (
      <HackathonDemoView
        wsConnected={wsConnected}
        onExitDemo={() => exitHackathonDemo()}
        onExploreDashboard={() => exitHackathonDemo('overview')}
        onOpenIntegrity={(executionId) => {
          setSelectedExecutionId(executionId);
          exitHackathonDemo('integrity');
        }}
        onDataChanged={() => void loadCoreData()}
      />
    );
  }

  if (showLanding) {
    return (
      <LandingView
        onLaunchDemo={(initialSection) => {
          if (initialSection) setActiveNav(initialSection);
          setShowLanding(false);
          if (typeof window !== 'undefined') {
            const url = new URL(window.location.href);
            url.searchParams.set('app', '1');
            window.history.replaceState({}, '', url.toString());
          }
        }}
      />
    );
  }

  const SidebarContent = (isCollapsed: boolean) => (
    <div className="flex h-full flex-col bg-pf-sidebar border-r border-pf-border">
      {/* Brand Header */}
      <div
        className={`h-14 flex items-center border-b border-pf-border shrink-0 ${
          isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <button
          type="button"
          onClick={() => setShowLanding(true)}
          title="Back to ProofFlow landing page"
          className="inline-flex items-center gap-2.5 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pf-accent rounded-md cursor-pointer"
        >
          <BrandMark className="h-7 w-7 shrink-0" />
          {!isCollapsed && (
            <span className="text-[15px] font-semibold tracking-tight text-pf-text font-display truncate">
              ProofFlow
            </span>
          )}
        </button>
        {!isCollapsed && (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(true)}
            aria-label="Collapse sidebar"
            title="Collapse sidebar ([)"
            className="hidden lg:inline-flex p-1.5 rounded-md text-pf-muted hover:text-pf-text hover:bg-pf-surface transition-colors cursor-pointer"
          >
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Grouped Navigation */}
      <nav
        className="flex-1 overflow-y-auto px-3 py-3.5 space-y-5"
        aria-label="Main navigation"
      >
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="space-y-0.5">
            {!isCollapsed && (
              <div className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wide text-pf-muted">
                {group.label}
              </div>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={isCollapsed ? item.label : undefined}
                  onClick={() => {
                    setActiveNav(item.id);
                    setMobileMenuOpen(false);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    isCollapsed ? 'justify-center p-2.5' : 'gap-2.5 px-2.5 py-2'
                  } ${
                    isActive
                      ? 'bg-pf-nav-active text-pf-accent-text'
                      : 'text-pf-secondary hover:text-pf-text hover:bg-pf-surface'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${isActive ? 'text-pf-accent' : 'text-pf-muted'}`}
                    aria-hidden="true"
                  />
                  {!isCollapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                  {!isCollapsed && item.id === 'anomalies' && openSecurityCount > 0 && (
                    <span className="font-mono text-[11px] font-semibold text-pf-failed-text tabular-nums">
                      {openSecurityCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Bottom Footer Actions */}
      <div className="p-3 border-t border-pf-border space-y-1">
        {isCollapsed ? (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(false)}
            aria-label="Expand sidebar"
            title="Expand sidebar ([)"
            className="w-full flex items-center justify-center p-2 rounded-lg text-pf-muted hover:text-pf-text hover:bg-pf-surface cursor-pointer"
          >
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setShowLanding(true)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium text-pf-secondary hover:text-pf-text hover:bg-pf-surface transition-colors cursor-pointer"
            >
              <Home className="h-4 w-4 text-pf-muted" aria-hidden="true" />
              <span>Product Overview</span>
            </button>
            <div className="px-2.5 pt-1 text-[11px] text-pf-muted leading-snug">
              Don&rsquo;t just trust AI. Verify it.
            </div>
          </>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-pf-bg text-pf-text flex">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-[width] duration-150 ${
          sidebarCollapsed ? 'w-[64px]' : 'w-[252px]'
        }`}
      >
        {SidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[264px] h-full relative z-10 pf-shadow-elevated">{SidebarContent(false)}</div>
          <button
            type="button"
            aria-label="Close navigation menu"
            className="flex-1 pf-overlay backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMobileMenuOpen(false)}
            className="absolute top-3.5 left-[272px] p-2 rounded-lg bg-pf-card border border-pf-border text-pf-text pf-shadow-elevated z-20 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-pf-header/95 backdrop-blur border-b border-pf-border flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-pf-secondary hover:bg-pf-surface hover:text-pf-text cursor-pointer"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 text-[13px] min-w-0">
              <span className="text-pf-muted whitespace-nowrap hidden sm:inline">
                {activeNavMeta.group}
              </span>
              <span className="text-pf-border-hover hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="text-pf-text font-semibold truncate">{activeNavMeta.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Workspace Scope Selector */}
            <select
              aria-label="Workspace scope"
              value={workspaceScope}
              onChange={(e) => setWorkspaceScope(e.target.value as WorkspaceScope)}
              className="hidden md:block pf-input px-2.5 py-1.5 text-xs font-medium text-pf-text cursor-pointer"
            >
              <option value="all">Workspace: All Runs</option>
              <option value="demo">Demo Runs Only</option>
              <option value="live">Live Runs Only</option>
            </select>

            {/* Command Palette / Search Trigger */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command palette and search"
              className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-pf-surface border border-pf-border text-xs text-pf-secondary hover:text-pf-text hover:border-pf-border-hover transition-colors whitespace-nowrap cursor-pointer"
            >
              <Search className="h-3.5 w-3.5 text-pf-muted shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Search...</span>
              <kbd className="hidden md:inline font-mono text-[10px] text-pf-muted border border-pf-border bg-pf-card rounded px-1 py-0.5">
                ⌘K
              </kbd>
            </button>

            {/* Theme Switcher */}
            <ThemeSwitcher variant="menu" />

            {/* Notifications Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                aria-label="Security notifications"
                className="relative p-2 rounded-lg text-pf-secondary bg-pf-card border border-pf-border hover:text-pf-text hover:bg-pf-surface hover:border-pf-border-hover transition-colors cursor-pointer"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {openSecurityCount > 0 && (
                  <span className="absolute -top-1 -right-1 h-4 min-w-[16px] px-1 rounded-full bg-pf-failed text-[10px] font-mono font-semibold text-white flex items-center justify-center">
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
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 z-30 rounded-xl bg-pf-card border border-pf-border pf-shadow-elevated overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-pf-border flex items-center justify-between bg-pf-surface">
                      <span className="text-xs font-semibold text-pf-text">Notifications</span>
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          setActiveNav('investigations');
                        }}
                        className="text-[11px] font-medium text-pf-accent-text hover:underline cursor-pointer"
                      >
                        Investigate all
                      </button>
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-pf-border">
                      {(overview?.securityEvents ?? []).length === 0 ? (
                        <p className="p-5 text-center text-xs text-pf-muted">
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
                            className="w-full px-4 py-3 text-left hover:bg-pf-surface transition-colors flex items-start gap-2.5 cursor-pointer"
                          >
                            {ev.severity === 'verified' ? (
                              <ShieldCheck className="h-4 w-4 text-pf-verified shrink-0 mt-0.5" aria-hidden="true" />
                            ) : (
                              <ShieldAlert
                                className={`h-4 w-4 shrink-0 mt-0.5 ${
                                  ev.severity === 'critical' ? 'text-pf-failed' : 'text-pf-warning'
                                }`}
                                aria-hidden="true"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-medium text-pf-text truncate">{ev.title}</span>
                                <span className="text-[10px] font-mono text-pf-muted shrink-0">
                                  {formatRelativeTime(ev.timestamp)}
                                </span>
                              </div>
                              <p className="mt-0.5 text-[11px] text-pf-secondary line-clamp-2">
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

            {/* Run Demo Primary CTA */}
            <button
              type="button"
              onClick={openHackathonDemo}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs pf-btn-primary whitespace-nowrap cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run Demo</span>
            </button>

            {/* User Profile Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                aria-label="User profile menu"
                className="flex items-center gap-2 rounded-lg bg-pf-card border border-pf-border hover:border-pf-border-hover hover:bg-pf-surface p-1 pr-2 transition-colors cursor-pointer"
              >
                <div className="h-6 w-6 rounded-md bg-pf-accent text-[11px] font-semibold text-white flex items-center justify-center shrink-0">
                  {userInitial}
                </div>
                <span className="hidden xl:inline text-xs font-medium text-pf-text max-w-[110px] truncate">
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
                  <div className="absolute right-0 mt-2 w-56 z-30 rounded-xl bg-pf-card border border-pf-border py-1.5 text-xs pf-shadow-elevated">
                    <div className="px-3.5 py-2 border-b border-pf-border">
                      <div className="font-semibold text-pf-text truncate">
                        {firebaseUser ? firebaseUser.displayName || 'Developer' : 'Guest Viewer'}
                      </div>
                      <div className="text-[11px] text-pf-muted truncate">
                        {firebaseUser ? firebaseUser.email : 'Sign in for keys & sharing'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setShowLanding(true);
                      }}
                      className="w-full px-3.5 py-2 text-left text-pf-secondary hover:text-pf-text hover:bg-pf-surface flex items-center gap-2 cursor-pointer"
                    >
                      <Home className="h-3.5 w-3.5 text-pf-muted" aria-hidden="true" />
                      <span>Landing Page</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setActiveNav('settings');
                      }}
                      className="w-full px-3.5 py-2 text-left text-pf-secondary hover:text-pf-text hover:bg-pf-surface flex items-center gap-2 cursor-pointer"
                    >
                      <Settings className="h-3.5 w-3.5 text-pf-muted" aria-hidden="true" />
                      <span>Settings &amp; API Keys</span>
                    </button>
                    {firebaseUser ? (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          void logOut();
                        }}
                        className="w-full px-3.5 py-2 text-left text-pf-failed-text hover:bg-pf-failed-bg flex items-center gap-2 cursor-pointer"
                      >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Sign out</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          signInWithGoogle().catch(() => setActiveNav('settings'));
                        }}
                        className="w-full px-3.5 py-2 text-left font-medium text-pf-accent-text hover:bg-pf-nav-active flex items-center gap-2 cursor-pointer"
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

        <main
          key={activeNav}
          className="flex-1 p-4 sm:p-6 lg:p-7 max-w-[1520px] w-full mx-auto pf-page-enter"
        >
          {activeNav === 'overview' && (
            <OverviewView
              data={overview}
              allExecutions={scopedExecutions}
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
              workflows={scopedWorkflows}
              loading={loading}
              error={error}
              onRefresh={loadCoreData}
              onInspectExecution={handleInspectExecution}
            />
          )}

          {activeNav === 'inspector' && (
            <ExecutionInspectorView
              executions={scopedExecutions}
              selectedExecutionId={selectedExecutionId}
              onSelectExecution={setSelectedExecutionId}
              onOpenIntegrity={handleVerifyExecution}
              onOpenTimeMachine={(id) => {
                setSelectedExecutionId(id);
                setActiveNav('timemachine');
              }}
              onOpenDemoModal={() => setDemoModalOpen(true)}
              refreshToken={refreshToken}
            />
          )}

          {activeNav === 'timemachine' && (
            <TimeMachineView
              executions={scopedExecutions}
              selectedExecutionId={selectedExecutionId}
              onSelectExecution={setSelectedExecutionId}
              onOpenIntegrity={handleVerifyExecution}
              refreshToken={refreshToken}
            />
          )}

          {activeNav === 'trust' && (
            <TrustCenterView
              executions={scopedExecutions}
              selectedExecutionId={selectedExecutionId}
              onSelectExecution={setSelectedExecutionId}
              onOpenIntegrity={handleVerifyExecution}
              onOpenPassport={(id) => {
                setSelectedExecutionId(id);
                setActiveNav('passport');
              }}
            />
          )}

          {activeNav === 'passport' && (
            <ProofPassportView
              executions={scopedExecutions}
              selectedExecutionId={selectedExecutionId}
              onSelectExecution={setSelectedExecutionId}
              onOpenPublicProof={(shareId) => {
                setPublicProofShareId(shareId);
                if (typeof window !== 'undefined') {
                  const url = new URL(window.location.href);
                  url.searchParams.set('proof', shareId);
                  window.history.replaceState({}, '', url.toString());
                }
              }}
            />
          )}

          {activeNav === 'investigations' && (
            <IncidentInvestigationView
              onOpenTimeMachine={(id) => {
                setSelectedExecutionId(id);
                setActiveNav('timemachine');
              }}
              onOpenIntegrity={handleVerifyExecution}
              refreshToken={refreshToken}
            />
          )}

          {activeNav === 'compare' && (
            <WorkflowComparisonView
              executions={scopedExecutions}
              initialLeftId={selectedExecutionId}
              onInspectExecution={handleInspectExecution}
            />
          )}

          {activeNav === 'tamperlab' && <TamperLabView />}

          {activeNav === 'irys' && (
            <IrysShowcaseView
              onOpenTimeMachine={(id) => {
                setSelectedExecutionId(id);
                setActiveNav('timemachine');
              }}
              onOpenTrustCenter={(id) => {
                setSelectedExecutionId(id);
                setActiveNav('trust');
              }}
              onOpenPassport={(id) => {
                setSelectedExecutionId(id);
                setActiveNav('passport');
              }}
              onOpenGraph={handleInspectExecution}
              onOpenInvestigations={() => setActiveNav('investigations')}
              onDataChanged={loadCoreData}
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
              executions={scopedExecutions}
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

      <CommandPalette
        open={paletteOpen}
        navItems={ALL_NAV_ITEMS}
        executions={executions}
        onClose={() => setPaletteOpen(false)}
        onNavigate={(section) => setActiveNav(section)}
        onSelectExecution={(id, target) => {
          setSelectedExecutionId(id);
          setActiveNav(target);
        }}
        onRunDemo={() => setDemoModalOpen(true)}
        onOpenLanding={() => setShowLanding(true)}
      />

      <RunDemoModal
        open={demoModalOpen}
        onClose={() => setDemoModalOpen(false)}
        onCompleted={handleDemoCompleted}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
