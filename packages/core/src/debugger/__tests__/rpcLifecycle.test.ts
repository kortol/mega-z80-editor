import net from "node:net";
import { once } from "node:events";
import { startDebugRpcTcp } from "../rpcServer";
import { DebugRpcClient } from "../rpcClient";
import { Z80DebugCore } from "../core";
import { Z80DebugSession } from "../debugSession";

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });
async function service() {
  const core = new Z80DebugCore(false);core.loadImage(Buffer.from([0xC3,0,1]),0x100);core.setEntry(0x100);
  const server=startDebugRpcTcp(new Z80DebugSession(core),"127.0.0.1",0);await once(server,"listening");
  cleanup.push(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  return {core,address:"127.0.0.1:"+(server.address() as net.AddressInfo).port};
}
async function connect(address:string, timeout=1000) {
  const client=new DebugRpcClient({requestTimeoutMs:timeout});await client.connect(address);cleanup.push(()=>client.close());return client;
}
async function peer(handler:(socket:net.Socket)=>void) {
  const sockets:net.Socket[]=[];const server=net.createServer(socket=>{sockets.push(socket);socket.on("error",()=>{});handler(socket);});server.listen(0,"127.0.0.1");await once(server,"listening");
  cleanup.push(()=>new Promise<void>(resolve=>{for(const socket of sockets)socket.destroy();server.close(()=>resolve());}));
  return "127.0.0.1:"+(server.address() as net.AddressInfo).port;
}
test("RPC long-run pause is responsive, read-only queries work, mutations/run are rejected",async()=>{
  const {address}=await service(),client=await connect(address);
  const run=client.request("run",{maxSteps:1000000000});
  expect((await client.request("getBackendInfo")).result).toMatchObject({protocolVersion:2,state:"running"});
  expect((await client.request("setRegisters",{a:1})).error?.code).toBe("INVALID_STATE");
  expect((await client.request("stepInstruction")).error?.code).toBe("INVALID_STATE");
  expect((await client.request("run",{maxSteps:1})).error?.code).toBe("INVALID_STATE");
  expect((await client.request("getRegisters")).result).toHaveProperty("pc");
  const pause=await client.request("pause"),stopped=await run;
  expect(pause.result).toMatchObject({kind:"pause",stop:{kind:"pause"},stopSequence:1});expect(stopped.result).toMatchObject({stop:{kind:"pause"},stopSequence:1});
  expect((await client.request("stepInstruction")).result).toMatchObject({stopSequence:2});
});
test("disconnecting an observer preserves run; disconnecting owner pauses and reconnect works",async()=>{
  const {address}=await service(),owner=await connect(address),observer=await connect(address);
  const run=owner.request("run",{maxSteps:1000000000}).catch(error=>error);observer.close();
  expect((await owner.request("getBackendInfo")).result).toMatchObject({state:"running"});owner.close();
  expect(await run).toMatchObject({code:"TRANSPORT_CLOSED"});
  await owner.connect(address);
  let info:any;
  for(let i=0;i<30;i++){info=(await owner.request("getBackendInfo")).result;if(info.state==="stopped")break;await new Promise(resolve=>setTimeout(resolve,5));}
  expect(info).toMatchObject({state:"stopped",stopSequence:1});expect((await owner.request("stepInstruction")).error).toBeUndefined();
});
test.each([
 ["addBreakpoint",{kind:"mem",access:"w",addr:1,enabled:true},"UNSUPPORTED"],
 ["addBreakpoint",{kind:"exec",addr:1,enabled:true,condition:"a"},"UNSUPPORTED"],
 ["readMemory",{addr:-1,len:1},"INVALID_ARGUMENT"],
 ["writeMemory",{addr:0,data:[256]},"INVALID_ARGUMENT"],
 ["setRegisters",{noSuchRegister:1},"INVALID_ARGUMENT"],
 ["run",{maxSteps:0},"INVALID_ARGUMENT"],
 ["unknown",{},"METHOD_NOT_FOUND"],
])("RPC diagnostic %s",async(method,params,code)=>{const {address}=await service(),client=await connect(address);expect((await client.request(method as string,params)).error?.code).toBe(code);});
test("invalid JSON/envelopes and UTF-8 split requests do not corrupt the connection",async()=>{
 const {address}=await service();const [host,port]=address.split(":");const socket=net.createConnection({host,port:Number(port)});cleanup.push(()=>{socket.destroy();});await once(socket,"connect");
 const responses:any[]=[];let carry="";let complete!:()=>void;const done=new Promise<void>(resolve=>complete=resolve);
 socket.on("data",data=>{carry+=data;let index;while((index=carry.indexOf("\n"))>=0){responses.push(JSON.parse(carry.slice(0,index)));carry=carry.slice(index+1);}if(responses.length===4)complete();});
 const request=Buffer.from('{"id":"あ","method":"ping"}\n');const split=request.indexOf(Buffer.from("あ"))+1;
 socket.write('bad json\nnull\n{"id":2,"method":"ping"}\n');socket.write(request.subarray(0,split));await new Promise(resolve=>setImmediate(resolve));socket.write(request.subarray(split));
 await done;expect(responses.map(r=>r.error?.code).filter(Boolean)).toEqual(["INVALID_JSON","INVALID_REQUEST"]);expect(responses.find(r=>r.id==="あ").result).toEqual({pong:true});
});
test("peer close rejects every pending request and resets partial UTF-8/frame data for reconnect",async()=>{
 let count=0;const address=await peer(socket=>{if(++count===1)socket.on("data",()=>{socket.write('{"id":1,"result":"partial');socket.end();});else socket.on("data",data=>{const req=JSON.parse(data.toString());socket.write(JSON.stringify({id:req.id,result:"new"})+"\n");});});
 const client=await connect(address);const first=client.request("one").catch(e=>e),second=client.request("two").catch(e=>e);
 expect(await first).toMatchObject({code:"TRANSPORT_CLOSED"});expect(await second).toMatchObject({code:"TRANSPORT_CLOSED"});await client.connect(address);expect((await client.request("three")).result).toBe("new");
});
test("timeout invalidates all pending requests and permits a fresh connection",async()=>{
 const address=await peer(()=>{}),client=await connect(address,50);const a=client.request("a").catch(e=>e),b=client.request("b").catch(e=>e);
 expect(await a).toMatchObject({code:"TIMEOUT"});expect(await b).toMatchObject({code:"TIMEOUT"});await client.connect(address);client.close();
});
test.each(["not json\n",'{"id":1,"error":{}}\n',"x".repeat(512)])("malformed or oversized response rejects pending",async(data)=>{
 const address=await peer(socket=>socket.on("data",()=>socket.write(data)));const client=new DebugRpcClient({requestTimeoutMs:1000,maxFrameBytes:128});cleanup.push(()=>client.close());await client.connect(address);
 await expect(client.request("ping")).rejects.toHaveProperty("code",data.length>128?"FRAME_TOO_LARGE":"INVALID_RESPONSE");
});
