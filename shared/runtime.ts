export const modes = { gray: '灰度测试', trial: '生产试运行', prod: '正式生产', stopped: '灰度 · 通知已暂停' } as const;
export type Mode = keyof typeof modes;
export type Runtime = { mode: Mode; revision: string };
export interface Change { at: string; actor: string; from: Mode; to: Mode }
export interface Preview {
  mode: Mode; source: string; rows: number; ruleVersion: string; rules: number;
  recipients: string[]; messages: number; unmatched: number; errors: string[]; proof: string;
}
export interface Personal { status: 'running'|'success'|'failed'; at: string; summary: string; sent?: boolean }
export type AdminRole='super'|'admin';
export const roleLabels={super:'超级管理员',admin:'管理员'} as const;
export interface AdminDirectory {admins:{miaodaUserId:string;name:string;role:AdminRole}[];version:string}
export type ResultRecipient={id:string;name:string};
export type ResultList={revision:string;version:string;people:ResultRecipient[]};
export interface Session extends Runtime { recipientCount:number; role:AdminRole; admin: true; name: string; personal: Personal|null; notifications: boolean }
