import { Engine } from './engine.js';
import { mountDirect } from './direct.js';
import { mountCloud } from './cloud.js';

export const inject=['connection','subprocess'];
export const name='dsh-voice-bridge';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});

export function apply(ctx,config) {
  ctx.inject(['llm','attachments'],mountDirect);
  mountCloud(ctx,name,'/api/voiceBridge/cloud');
  const engine=new Engine(ctx.subprocess,config);
  ctx.effect(()=>()=>engine.dispose(), 'qwen: decoder');
  ctx.effect(()=>ctx.connection.fetch.register({
    path:'/api/voiceBridge/voice', methods:['POST'], requestBody:'streaming',
    async fetch(request) {
      const h=request.headers;
      if (h.get('content-type')!=='application/octet-stream' || h.get('x-qv-version')!=='1') return reply({error:'格式错误。'},415);
      const action=h.get('x-qv-action'),id=h.get('x-qv-id')||'',mode=h.get('x-qv-mode');
      const seq=Number(h.get('x-qv-seq'));
      const limit=['preview','final'].includes(action)?960000:0;
      const chunks=[];let size=0;
      try {
        if(request.body) for await(const part of request.body) {
          if((size+=part.byteLength)>limit) return reply({error:'片段过大。'},413);
          chunks.push(part);
        }
        if(request.signal.aborted) return reply({error:'请求已取消。'},409);
        const data=await engine.handle({action,id,mode,seq,pcm:Buffer.concat(chunks,size),signal:request.signal});
        return reply(data);
      } catch(error) {
        return error?.public ? reply({error:error.message},error.status) : reply({error:'本地语音服务暂不可用。'},503);
      }
    },
  }), 'qwen: local voice');
}
