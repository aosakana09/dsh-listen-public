import type {ToolDefinition} from '@deepseek-ai/dsh-tools';
export interface ListenConfig {
  python?: string; ffmpeg?: string; musicDir?: string; demucsPython?: string;
  model?: 'tiny'|'base'|'small'|'medium'|'large-v3'; assets?: string; offline?: boolean;
}
export interface ListenDeps {
  worldDir: string; roomDir: string; config?: ListenConfig;
  run?: (command:string,args:string[],signal:AbortSignal,timeout:number,env:NodeJS.ProcessEnv)=>Promise<string>;
  onProgress?: (message:string,stage:string)=>void;
  prepareEnvironment?: (options:Record<string, unknown>)=>Promise<{pythonPath:string;ffmpegPath:string;soundAssets:string;model:string}>;
}
export function createListenModule(deps: ListenDeps): {tools():ToolDefinition[]; probe():Promise<void>; stop():void};
