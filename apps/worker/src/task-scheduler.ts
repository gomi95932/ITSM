type Task = { name:string; intervalMs:number; run:()=>Promise<unknown> };
export type TaskStatus = {
  running:boolean;
  nextAt:number;
  startedAt?:number;
  lastSucceededAt?:number;
  lastDurationMs?:number;
  consecutiveFailures:number;
  lastError?:string;
};

export class TaskScheduler {
  private readonly tasks = new Map<string, Task & { status:TaskStatus; pending?:Promise<void> }>();
  private stopped = false;

  constructor(private readonly now:()=>number = Date.now, private readonly onError:(name:string)=>void = () => {}) {}

  add(task:Task) {
    if(this.tasks.has(task.name)||!Number.isFinite(task.intervalMs)||task.intervalMs<=0)throw new Error('INVALID_WORKER_TASK');
    this.tasks.set(task.name,{...task,status:{running:false,nextAt:0,consecutiveFailures:0}});
  }

  tick() {
    if(this.stopped)return;
    const now=this.now();
    for(const task of this.tasks.values()) {
      if(task.pending||now<task.status.nextAt)continue;
      const dueAt=task.status.nextAt||now;
      task.status.nextAt=dueAt+(Math.floor((now-dueAt)/task.intervalMs)+1)*task.intervalMs;
      task.status.startedAt=now;
      task.status.running=true;
      // Keep a task in flight until completion, including synchronous failures.
      task.pending=Promise.resolve().then(task.run).then(()=>{
        task.status.lastSucceededAt=this.now();
        task.status.consecutiveFailures=0;
        delete task.status.lastError;
      },()=>{
        task.status.consecutiveFailures++;
        task.status.lastError='TASK_FAILED';
        this.onError(task.name);
      }).finally(()=>{
        task.status.lastDurationMs=this.now()-now;
        task.status.running=false;
        task.pending=undefined;
      });
    }
  }

  snapshot():Record<string,TaskStatus> {
    return Object.fromEntries([...this.tasks].map(([name,task])=>[name,{...task.status}]));
  }

  heartbeat(required:string[]):number|undefined {
    const times=required.map(name=>this.tasks.get(name)?.status.lastSucceededAt);
    return times.every((time):time is number=>time!==undefined)?Math.min(...times):undefined;
  }

  async stop() {
    this.stopped=true;
    await Promise.allSettled([...this.tasks.values()].map(task=>task.pending));
  }
}
