export type NavSection =
  | 'overview'
  | 'workflows'
  | 'inspector'
  | 'timemachine'
  | 'trust'
  | 'passport'
  | 'investigations'
  | 'compare'
  | 'tamperlab'
  | 'irys'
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

export type TrustFactorStatus = 'passed' | 'partial' | 'failed' | 'unknown';

export interface TrustScoreFactorDTO {
  id:
    | 'cryptographic_integrity'
    | 'signature_verification'
    | 'record_completeness'
    | 'sequence_consistency'
    | 'agent_identity';
  label: string;
  maxPoints: number;
  awardedPoints: number | null; // null when evidence is unavailable / unverified
  status: TrustFactorStatus;
  explanation: string;
  deductions: string[];
}

export interface TrustScoreDTO {
  executionId: string;
  workflowId: string;
  overallScore: number; // 0..100 over verifiable points
  maxVerifiablePoints: number;
  knownPoints: number;
  hasUnknownEvidence: boolean;
  criticalFailure: boolean;
  failureReasons: string[];
  assuranceLevel: 'high' | 'moderate' | 'low' | 'unverified' | 'failed';
  disclaimer: string;
  computedAt: string;
  factors: TrustScoreFactorDTO[];
}

export type IncidentCategory = 'cryptographic' | 'heuristic';

export interface IncidentTimelineEntryDTO {
  timestamp: string;
  eventId: string | null;
  agentName: string | null;
  label: string;
  detail: string;
  kind: 'event' | 'violation' | 'anomaly' | 'check';
}

export interface IncidentRecordDTO {
  incidentId: string;
  category: IncidentCategory;
  type:
    | 'modified_record'
    | 'missing_event'
    | 'invalid_signature'
    | 'broken_hash_chain'
    | 'duplicate_event'
    | 'unexpected_state_transition'
    | 'agent_execution_failure'
    | 'abnormal_execution_duration';
  severity: 'critical' | 'high' | 'medium' | 'low';
  title: string;
  workflowId: string;
  workflowName: string;
  executionId: string;
  affectedAgents: string[];
  firstInconsistency: string;
  evidence: string[];
  potentialImpact: string;
  remediation: string;
  detectedAt: string;
  timeline: IncidentTimelineEntryDTO[];
}

export interface ProofPassportEventSummaryDTO {
  eventId: string;
  sequenceIndex: number;
  parentEventId: string | null;
  agentId?: string | null;
  agentName: string;
  eventType: string;
  label: string;
  status: string;
  durationMs: number;
  timestamp: string;
  hashVersion: string;
  prevHash: string;
  eventHash: string;
  sanitizedInput: Record<string, unknown>;
  sanitizedOutput: Record<string, unknown>;
  sanitizedMetadata: Record<string, unknown>;
}

export interface ProofPassportDTO {
  passportSchemaVersion: 'pf-passport-v1';
  issuedAt: string;
  executionId: string;
  workflowId: string;
  workflowName: string;
  executionStatus: ExecutionStatus;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  eventCount: number;
  agents: Array<{
    agentId: string | null;
    agentName: string;
    registered: boolean;
  }>;
  events: ProofPassportEventSummaryDTO[];
  terminalEventHash: string | null;
  merkleRoot: string | null;
  signature: {
    algorithm: 'Ed25519';
    keyId: string;
    value: string;
    committedAt: string | null;
    commitmentVersion: string | null;
  } | null;
  publicVerification: {
    keyDiscoveryPath: string;
    publicKeyPem: string | null;
    publicKeyId: string | null;
  };
  trustedCheckpointReferences: Array<{
    type: 'server_finalization' | 'integrity_check';
    referenceId: string;
    rootOrTerminalHash: string;
    recordedAt: string;
  }>;
  verificationResult: {
    status: VerificationStatus;
    validEventsCount: number;
    totalEventsChecked: number;
    firstBrokenEventId: string | null;
    summary: string;
  };
  trustScore: TrustScoreDTO;
  privacyNotice: string;
}

export interface ProofPassportVerifyResultDTO {
  internallyConsistent: boolean;
  matchesTrustedCheckpoint: boolean;
  keyTrustLevel: 'trusted_registry' | 'self_embedded' | 'untrusted' | 'unsigned';
  checkpointStatus: 'matched' | 'mismatch' | 'unavailable';
  status: 'verified' | 'tampered' | 'invalid' | 'unverified';
  executionId: string | null;
  passportSchemaVersion: string | null;
  checks: Array<{
    id: string;
    label: string;
    passed: boolean | null;
    detail: string;
  }>;
  issues: string[];
  summary: string;
}

export interface PublicProofSnapshotDTO {
  shareId: string;
  workflowSummary: {
    workflowId: string;
    workflowName: string;
    title: string;
  };
  verificationStatus: VerificationStatus;
  integrityStatus: IntegrityStatus;
  proofFingerprint: string;
  recordedAt: string;
  agentCount: number;
  eventCount: number;
  assuranceScore: number;
  assuranceLevel: TrustScoreDTO['assuranceLevel'];
  terminalEventHash: string | null;
  merkleRoot: string | null;
  signed: boolean;
  signingKeyId: string | null;
  isRevoked: boolean;
  createdAt: string;
  privacyNotice: string;
}

export interface PublicProofListItemDTO {
  shareId: string;
  executionId: string;
  workflowId: string;
  title: string;
  proofFingerprint: string;
  isRevoked: boolean;
  revokedAt: string | null;
  createdAt: string;
  expiresAt: string | null;
}

export interface TamperLabScenarioMetaDTO {
  scenarioId:
    | 'modified_payload'
    | 'deleted_event'
    | 'reordered_events'
    | 'duplicate_event'
    | 'invalid_signature'
    | 'modified_timestamp'
    | 'recomputed_chain';
  label: string;
  shortDescription: string;
  testsTrustBoundary: boolean;
}

export interface TamperLabRunResultDTO {
  scenario: TamperLabScenarioMetaDTO;
  executionId: string;
  original: {
    verified: boolean;
    status: string;
    summary: string;
    eventCount: number;
    merkleRoot: string;
    keyTrustLevel: string;
  };
  tampered: {
    verified: boolean;
    status: string;
    summary: string;
    eventCount: number;
    merkleRoot: string | null;
    keyTrustLevel: string;
    issues: string[];
  };
  firstDetectedInconsistency: string;
  cryptographicEvidence: string[];
  verificationLimitations: string;
  eventChanges: Array<{
    eventId: string;
    field: string;
    before: string;
    after: string;
  }>;
  isolated: true;
}

export interface WorkflowComparisonDTO {
  leftExecution: ExecutionSummary;
  rightExecution: ExecutionSummary;
  leftTrustScore: TrustScoreDTO;
  rightTrustScore: TrustScoreDTO;
  sameWorkflow: boolean;
  durationDeltaMs: number;
  agentSequenceMatch: boolean;
  leftAgentSequence: string[];
  rightAgentSequence: string[];
  toolCallSummary: {
    leftTools: string[];
    rightTools: string[];
    addedInRight: string[];
    removedFromLeft: string[];
  };
  failureSummary: {
    leftFailures: number;
    rightFailures: number;
  };
  stepDiffs: Array<{
    stepIndex: number;
    left: {
      eventId: string;
      agentName: string;
      eventType: string;
      label: string;
      status: string;
      durationMs: number;
      eventHash: string;
    } | null;
    right: {
      eventId: string;
      agentName: string;
      eventType: string;
      label: string;
      status: string;
      durationMs: number;
      eventHash: string;
    } | null;
    status: 'match' | 'changed' | 'added' | 'removed';
    changedFields: string[];
    outputDiffKeys: string[];
  }>;
  disclaimer: string;
}

export interface IrysShowcaseDTO {
  adapterVersion: string;
  referenceRepo: string;
  mode: 'local_adapter';
  liveIrysNetworkConnected: false;
  notice: string;
  latestExecutionId: string | null;
  workflowId: string;
  components: Array<{
    role: string;
    agentName: string;
    responsibility: string;
  }>;
}

