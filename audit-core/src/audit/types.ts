import type {Finding,ScopeId,Command,CommandResult,SonarClient} from "../plugins/contract.ts";
import type {Task,Inventory} from "./inventory.ts";
export type State="completed"|"partial"|"blocked"|"failed"|"not-applicable";
export interface ExecutionEvidence {id:string;kind:"build"|"test";state:"passed"|"failed"|"blocked";durationMs:number;mode:"installed-copy"|"clean-isolated"|"none";reason:string;exitCode?:number;bundles?:{file:string;bytes:number}[];cases?:number}
export interface ScopeReceipt {scope:ScopeId;status:State;findings:Finding[];limitations:string[];durationMs:number;toolCalls:{tool:string;status:"passed"|"failed"|"blocked";durationMs:number}[];coverage:{languages:string[];method:string}}
export interface ToolAvailability {name:string;available:boolean;version?:string}
export interface AuditReport {schema:"nightshift.audit.v2";runId:string;project:string;startedAt:string;finishedAt:string;inventory:Omit<Inventory,"files">;tools:ToolAvailability[];execution:ExecutionEvidence[];scopes:ScopeReceipt[];totals:{findings:number;byStatus:Record<State,number>;review:number;autoFixEligible:number};targetUnchanged:boolean|null;releaseGate:"unverified";}
export interface AuditOptions {workDir:string;approvedTasks?:string[];signal?:AbortSignal;sonar?:SonarClient;allowRegistry?:boolean;runner?:{run(task:Task,repo:string,workDir:string,signal:AbortSignal):Promise<ExecutionEvidence>};toolRunner?:(cmd:Command)=>Promise<CommandResult>}
