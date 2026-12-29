export interface TrainingSummary {
  /** 北京时间，YYYY-MM-DDTHH:mm。未维护时保持为空。 */
  trainingAt: string | null;
  scanId: string | null;
  afterRows: number;
  noncompliantRows: number;
  issueItems: number;
  unknownRows: number;
  scopeType?: 'full' | 'scoped';
}
