import type { Mode, Runtime } from '@shared/runtime';
import { GRAY_SOURCE } from './gray-policy';

export const RUNTIME_KEY = 'inspection.runtime';
export const TEST_SOURCE = { key: 'archive_26', tableId: 'tblPublicTest', appToken: 'base_public_test' };
export const target = (mode: Mode) => mode === 'gray' || mode === 'stopped' ? TEST_SOURCE : GRAY_SOURCE;
export type SourceIdentity = {
  key:string; name?:string; tableId:string; appToken:string|null; readerMode:string;
  enabled:boolean; status:string; pluginInstanceId:string|null;
};

export function sourceScope(row:SourceIdentity) {
  if(!row.enabled || row.status!=='ready') return 'unavailable';
  const matches=(target:typeof TEST_SOURCE)=>row.key===target.key && row.tableId===target.tableId &&
    row.appToken===target.appToken && row.readerMode==='openapi';
  if(matches(GRAY_SOURCE)) return 'formal';
  if(row.key===GRAY_SOURCE.key || row.tableId===GRAY_SOURCE.tableId) return 'unavailable';
  if(matches(TEST_SOURCE)) return 'test';
  return (row.readerMode==='openapi' ? row.appToken : row.pluginInstanceId) ? 'extra' : 'unavailable';
}

export function allowsSource(row:SourceIdentity,mode:Mode,automatic:boolean,explicit:boolean) {
  const scope=sourceScope(row);
  if(mode==='stopped' || scope==='unavailable') return false;
  if(mode!=='gray') return scope==='formal';
  if(automatic) return scope==='test';
  return scope!=='formal' || explicit;
}

export const parseRuntime = (raw?: string|null): Runtime => {
  const [mode, revision, ...extra] = (raw ?? '').split('|');
  if ((mode === 'gray' || mode === 'trial' || mode === 'prod' || mode === 'stopped') &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(revision) && !extra.length) return { mode, revision };
  return { mode: 'stopped', revision: 'invalid' };
};
export const recordPrefix = (mode: Mode) => mode === 'prod' ? 'p:' : mode === 'trial' ? 't:' : '';
export const versionPrefix = (mode: Mode) => mode === 'prod' ? 'P-' : mode === 'trial' ? 'T-' : 'R-';
export function acceptsActor(id:string, employee:string|null, sender:string, actualOpen:string|null, eventOpen?:string) {
  return Boolean(id && employee && (sender || eventOpen) && (!sender || sender===employee) &&
    (!eventOpen || actualOpen===eventOpen));
}
export function requireSwitch(mode: string, phrase: string, proof: string, expected: string) {
  return (mode === 'prod' || mode === 'trial' || mode === 'gray') && !!expected && proof === expected
    && (mode !== 'prod' || phrase === '确认正式上线');
}
export const validPersonal = (mode: Mode, revision: string, current: Runtime) =>
  (mode === 'gray' || mode === 'trial') && mode === current.mode && revision === current.revision;
