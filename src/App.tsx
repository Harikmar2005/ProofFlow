import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  Bot,
  Code2,
  GitBranch,
  LayoutDashboard,
  Menu,
  Play,
  Settings,
  ShieldCheck,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ExecutionSummary,
  NavSection,
  OverviewStatsDTO,
  WorkflowSummary,
} from './shared/types.ts';
import { apiFetch, auth, signInWithGoogle } from './lib/firebase.ts';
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
        apiFetch('/api/v1/overview'),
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
  }, []);

  useEffect(() => {
    loadCoreData();
  }, [loadCoreData]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
    });
    return unsub;
  }, []);

  // Real-time WebSocket listener for live trace updates
  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    let socket: WebSocket | null = null;
    try {
      socket = new WebSocket(wsUrl);
      socket.onopen = () => setWsConnected(true);
      socket.onclose = () => setWsConnected(false);
      socket.onerror = () => setWsConnected(false);
      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (
            msg.type === 'execution_completed' ||
            msg.type === 'integrity_verified' ||
            msg.type === 'anomaly_updated' ||
            msg.type === 'workflow_created'
          ) {
            loadCoreData();
          }
        } catch {
          // ignore malformed messages
        }
      };
    } catch {
      setWsConnected(false);
    }
    return () => {
      socket?.close();
    };
  }, [loadCoreData]);

  function handleInspectExecution(executionId: string) {
    setSelectedExecutionId(executionId);
    setActiveNav('inspector');
    setMobileMenuOpen(false);
  }

  function handleVerifyExecution(executionId: string) {
    setSelectedExecutionId(executionId);
    setActiveNav('integrity');
    setMobileMenuOpen(false);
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

  const SidebarContent = (
    <div className="flex h-full flex-col bg-[#0D121D] border-r border-slate-800/80">
      <div className="px-5 h-16 flex items-center gap-3 border-b border-slate-800/70 shrink-0">
        <BrandMark className="h-7 w-7 shrink-0" />
        <div className="min-w-0">
          <div className="text-base font-semibold tracking-tight text-white leading-tight font-display">
            ProofFlow
          </div>
          <div className="text-[11px] text-slate-500 truncate">Verifiable AI Infrastructure</div>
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
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[#172133] text-white'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-[#131B2A]'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${isActive ? 'text-cyan-400' : 'text-slate-500'}`}
                aria-hidden="true"
              />
              <span className="truncate">{item.label}</span>
              {item.id === 'anomalies' && (overview?.openCriticalAnomalies ?? 0) > 0 && (
                <span className="ml-auto font-mono text-[10px] text-rose-400 tabular-nums">
                  {overview!.openCriticalAnomalies}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-3.5 border-t border-slate-800/70 text-[11px] text-slate-500 space-y-1.5">
        <div className="flex items-center gap-2 text-slate-400">
          <Activity className={`h-3.5 w-3.5 ${wsConnected ? 'text-emerald-400' : 'text-slate-500'}`} />
          <span>{wsConnected ? 'Live stream connected' : 'Stream reconnecting'}</span>
        </div>
        <p className="text-[11px] text-slate-500 leading-snug">
          Every AI Action. Every Decision. Verifiably Recorded.
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#E6ECF5] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[252px] shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[260px] h-full relative z-10">{SidebarContent}</div>
          <button
            type="button"
            aria-label="Close navigation menu"
            className="flex-1 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMobileMenuOpen(false)}
            className="absolute top-4 left-[268px] p-2 rounded-lg bg-[#111826] text-slate-200 z-20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar — clean breadcrumb + primary action + account */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 bg-[#0B0F17]/95 backdrop-blur border-b border-slate-800/80 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-slate-400 hover:bg-[#111826] hover:text-white"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="text-slate-500 whitespace-nowrap">ProofFlow</span>
              <span className="text-slate-600" aria-hidden="true">/</span>
              <span className="text-slate-200 font-medium truncate">{activeNavMeta.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {firebaseUser ? (
              <button
                type="button"
                onClick={() => setActiveNav('settings')}
                className="hidden sm:inline-flex items-center gap-2 text-xs text-slate-300 hover:text-white transition-colors whitespace-nowrap"
              >
                <span className="max-w-[160px] truncate">{firebaseUser.email}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => signInWithGoogle().catch(() => setActiveNav('settings'))}
                className="hidden sm:inline-flex items-center px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap"
              >
                Sign in
              </button>
            )}

            <button
              type="button"
              onClick={() => setDemoModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Run Demo</span>
            </button>
          </div>
        </header>

        {/* Inline Notification Toast */}
        {toast && (
          <div className="mx-4 sm:mx-6 lg:mx-8 mt-4 rounded-lg bg-[#111826] border border-cyan-500/40 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-cyan-200">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-white"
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
              loading={loading}
              error={error}
              onRetry={loadCoreData}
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
