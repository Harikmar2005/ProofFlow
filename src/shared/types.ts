export type NavSection =
  | 'overview'
  | 'workflows'
  | 'inspector'
  | 'agents'
  | 'tools'
  | 'integrity'
  | 'anomalies'
  | 'integration'
  | 'settings';

export type ExecutionStatus = 'running' | 'success' | 'failed';
export type VerificationStatus =
  | 'verified'
  | 'tampered'
  | 'invalid'
  | 'empty'
  | 'unsupported_version';
export type IntegrityStatus =
  | 'verified'
  | 'tampered'
  | 'unverified'
  | 'invalid'
  | 'empty'
  | 'unsupported_version';
export type AnomalySeverity = 'critical' | 'high' | 'medium' | 'low' | 'informational';
export type AnomalyStatus = 'open' | 'investigating' | 'acknowledged';

export interface WorkflowSummary {
  id: number;
  workflowId: string;
  name: string;
  description: string;
  status: string;
  isDemo: boolean;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  executionCount: number;
  successCount: number;
  failedCount: number;
  lastExecutionAt: string | null;
  lastExecutionId: string | null;
}

export interface ExecutionSummary {
  id: number;
  executionId: string;
  workflowDbId: number;
  workflowId: string;
  workflowName: string;
  prompt: string;
  finalResponse: string | null;
  status: ExecutionStatus;
  integrityStatus: IntegrityStatus;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  totalEvents: number;
  isDemo: boolean;
  triggeredBy: string;
  agentCount: number;
  toolCount: number;
  agents: string[];
  commitmentVersion?: string | null;
  merkleRoot?: string | null;
  finalEventHash?: string | null;
  commitmentSignature?: string | null;
  signingKeyId?: string | null;
  committedAt?: string | null;
  finalizedAt?: string | null;
}

export interface ExecutionEventDTO {
  id: number;
  eventId: string;
  executionDbId: number;
  executionId: string;
  sequenceIndex: number;
  parentEventId: string | null;
  agentId: string | null;
  agentName: string;
  eventType: string;
  label: string;
  inputPayload: Record<string, unknown>;
  outputPayload: Record<string, unknown>;
  metadata: Record<string, unknown>;
  status: string;
  durationMs: number;
  eventTimestamp: string;
  prevHash: string;
  eventHash: string;
  hashVersion?: string;
  isTamperedDemo: boolean;
  hasBackup: boolean;
}

export interface GraphNodeDTO {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: {
    event: ExecutionEventDTO;
    integrityFlag: 'valid' | 'tampered' | 'broken_link' | 'unverified';
    nodeKind: 'user' | 'agent' | 'tool' | 'verification' | 'output' | 'error';
  };
}

export interface GraphEdgeDTO {
  id: string;
  source: string;
  target: string;
  type?: string;
  animated?: boolean;
  label?: string;
  data?: {
    isBrokenLink: boolean;
  };
}

export interface IntegrityEventDetail {
  eventId: string;
  sequenceIndex: number;
  label: string;
  hashVersion?: string;
  storedPrevHash: string;
  expectedPrevHash: string;
  storedHash: string;
  recomputedHash: string;
  prevLinkValid: boolean;
  digestValid: boolean;
  parentValid: boolean;
  sequenceValid?: boolean;
  uniqueEventId?: boolean;
  executionIdValid?: boolean;
  hashFormatValid?: boolean;
  timestampValid?: boolean;
  issue: string | null;
}

export interface IntegrityCheckDTO {
  checkId: string;
  executionId: string;
  status: VerificationStatus;
  totalEventsChecked: number;
  validEventsCount: number;
  firstBrokenEventId: string | null;
  affectedEventIds: string[];
  details: IntegrityEventDetail[];
  summary: string;
  checkedBy: string;
  checkedAt: string;
  hashVersionsSeen?: string[];
}

export interface AgentStatsDTO {
  agentId: string;
  name: string;
  agentType: string;
  description: string;
  modelHint: string;
  isRegistered: boolean;
  isDemo: boolean;
  executionCount: number;
  eventCount: number;
  successRate: number;
  failureRate: number;
  avgDurationMs: number;
  lastActivityAt: string | null;
  toolsUsed: string[];
}

export interface AgentDependencyEdgeDTO {
  source: string;
  target: string;
  count: number;
}

export interface ToolInvocationDTO {
  invocationId: string;
  executionId: string;
  workflowName: string;
  eventId: string;
  toolName: string;
  callingAgent: string;
  inputMetadata: Record<string, unknown>;
  outputMetadata: Record<string, unknown>;
  durationMs: number;
  status: string;
  invokedAt: string;
}

export interface ToolStatDTO {
  toolName: string;
  totalCalls: number;
  successCount: number;
  failedCount: number;
  avgDurationMs: number;
  successRate: number;
  callers: string[];
}

export interface AnomalyDTO {
  alertId: string;
  executionRef: string | null;
  eventId: string | null;
  anomalyType: string;
  severity: AnomalySeverity;
  description: string;
  detectionReason: string;
  status: AnomalyStatus;
  detectedAt: string;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  resolutionNotes: string | null;
}

export type AnalyticsRange = '24h' | '7d' | '30d';
export type AnalyticsGranularity = 'hourly' | 'daily' | 'weekly';

export interface SecurityFeedItemDTO {
  id: string;
  kind: 'verified' | 'integrity_mismatch' | 'anomaly';
  title: string;
  description: string;
  executionId: string | null;
  timestamp: string;
  severity: 'verified' | 'warning' | 'critical' | 'info';
  statusLabel: string;
}

export interface AgentOverviewActivityDTO {
  name: string;
  executions: number;
  events: number;
  succeededTasks: number;
  failedTasks: number;
  avgDurationMs: number;
}

export interface OverviewPeriodTrendsDTO {
  totalExecutionsDeltaPct: number | null;
  activeAgentsDeltaPct: number | null;
  verifiedRateDeltaPts: number | null;
  anomaliesDeltaCount: number | null;
  comparisonLabel: string;
}

export interface OverviewStatsDTO {
  range: AnalyticsRange;
  granularity: AnalyticsGranularity;
  totalWorkflows: number;
  totalExecutions: number;
  activeAgents: number;
  successfulExecutions: number;
  failedExecutions: number;
  recordedEvents: number;
  integrityVerificationRate: number;
  verifiedExecutions: number;
  tamperedExecutions: number;
  pendingExecutions: number;
  detectedAnomalies: number;
  openCriticalAnomalies: number;
  trends: OverviewPeriodTrendsDTO;
  activitySeries: Array<{
    label: string;
    total: number;
    success: number;
    failed: number;
    events: number;
  }>;
  agentDistribution: Array<{
    name: string;
    events: number;
    avgDurationMs: number;
  }>;
  agentActivity: AgentOverviewActivityDTO[];
  toolStats: ToolStatDTO[];
  securityEvents: SecurityFeedItemDTO[];
  recentExecutions: ExecutionSummary[];
  recentAnomalies: AnomalyDTO[];
}

export interface UserProfileDTO {
  uid: string;
  email: string;
  displayName: string;
  role: string;
  orgName: string;
  notificationPrefs: {
    emailCritical: boolean;
    emailTampering: boolean;
    webhookEnabled: boolean;
    webhookUrl: string;
    digestCadence: 'realtime' | 'hourly' | 'daily';
  };
  securityPrefs: {
    autoVerifyOnComplete: boolean;
    strictAgentAllowlist: boolean;
    requireSignedIngestion: boolean;
    retentionDays: number;
  };
  projectConfig: {
    projectName: string;
    environment: 'development' | 'staging' | 'production';
    defaultHashAlgorithm: string;
    allowedTools: string[];
  };
}

export interface ApiKeyDTO {
  keyId: string;
  name: string;
  keyPrefix: string;
  roleScope: string;
  isActive: boolean;
  lastUsedAt: string | null;
  createdAt: string;
}
