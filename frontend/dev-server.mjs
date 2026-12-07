// Local static preview only. Business API and persistence belong to backend/.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
const port=Number(process.env.FRONTEND_PORT || 5173);
const api=process.env.LEDGER_API_ORIGIN;
if(api && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(api)) throw new Error('LEDGER_API_ORIGIN must be a loopback HTTP origin');
const assets={'/':['index.html','text/html'],'/index.html':['index.html','text/html'],'/styles.css':['styles.css','text/css'],'/app.js':['app.js','text/javascript'],'/domain.mjs':['domain.mjs','text/javascript']};
const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname.startsWith('/api/')){
    if(!api){res.writeHead(503,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:{code:'API_NOT_CONFIGURED',message:'尚未连接本地记账服务。请配置预览服务的 LEDGER_API_ORIGIN。'}}));return;}
    const target=http.request(new URL(req.url,api),{method:req.method,headers:{...req.headers,host:new URL(api).host},timeout:20000},upstream=>{
      res.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(res);
      upstream.on('error',()=>res.destroy());
    });
    target.on('timeout',()=>target.destroy());
    target.on('error',()=>{
      if(res.headersSent){res.destroy();return;}
      res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify({error:{code:'NETWORK_ERROR',message:'无法连接本地记账服务。'}}));
    });
    req.on('aborted',()=>target.destroy());req.pipe(target);return;
  }
  const asset=assets[url.pathname];
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}
  if(!asset){res.writeHead(404);res.end();return;}
  try{const body=await readFile(new URL(asset[0],import.meta.url));res.writeHead(200,{'Content-Type':asset[1]+'; charset=utf-8'});res.end(req.method==='HEAD'?undefined:body);}
  catch{res.writeHead(500);res.end('Unable to read frontend asset');}
});
server.listen(port,'127.0.0.1',()=>console.log('Frontend: http://127.0.0.1:'+server.address().port));
