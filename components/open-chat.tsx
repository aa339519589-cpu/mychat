"use client"
import {useState,useEffect,useRef} from "react"
type Msg={role:"user"|"assistant",content:string}
export default function OpenChat(){
 const [messages,setMessages]=useState<Msg[]>([]),[draft,setDraft]=useState(""),[key,setKey]=useState(""),[model,setModel]=useState("moonshotai/kimi-k3.1-pro"),[settings,show]=useState(false),[busy,wait]=useState(false),[error,fail]=useState("")
 const bottom=useRef<HTMLDivElement>(null)
 useEffect(()=>{try{setMessages(JSON.parse(localStorage.getItem("mychat-local")||"[]"));setKey(sessionStorage.getItem("mychat-key")||"")}catch{}},[])
 useEffect(()=>{if(!busy) localStorage.setItem("mychat-local",JSON.stringify(messages))},[messages,busy])
 useEffect(()=>{if(busy)bottom.current?.scrollIntoView({block:"end"})},[messages,busy])
 async function send(){
 if(!draft.trim()||busy)return
 if(!key){show(true);return}
 const next:Msg[]=[...messages,{role:"user",content:draft.trim()}]
 setMessages([...next,{role:"assistant",content:""}]);setDraft("");wait(true);fail("")
 try{
 const r=await fetch("/api/open-chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key,model,messages:next})})
 if(!r.ok||!r.body)throw Error("模型请求失败，请检查 API Key")
 const reader=r.body.getReader(),decoder=new TextDecoder();let text="",pending=""
 for(;;){const {value,done}=await reader.read();if(done)break;pending+=decoder.decode(value,{stream:true});const lines=pending.split("\n");pending=lines.pop()||"";
 for(const line of lines){if(!line.startsWith("data:"))continue;try{const obj=JSON.parse(line.slice(5));text+=obj.choices?.[0]?.delta?.content||"";setMessages([...next,{role:"assistant",content:text}])}catch{}}}
 }catch(e){fail(e instanceof Error?e.message:"请求失败")}finally{wait(false)}
 }
 return <main className="open-chat"><header><strong>MyChat</strong><button onClick={()=>show(!settings)}>模型设置</button><button onClick={()=>{if(!busy){setMessages([]);fail("")}}}>新对话</button></header>
 {settings&&<section><label>Open Math OS API Key<input type="password" value={key} onChange={e=>{setKey(e.target.value);sessionStorage.setItem("mychat-key",e.target.value)}}/></label><label>模型 ID<input value={model} onChange={e=>setModel(e.target.value)}/></label><button onClick={()=>show(false)}>完成</button></section>}
 <article>{!messages.length&&<h1>今天想聊些什么？</h1>}{messages.map((m,i)=><div key={i} className={m.role}>{m.content}</div>)}<div ref={bottom}/></article>
 <footer><textarea placeholder="输入消息…" value={draft} onChange={e=>setDraft(e.target.value)}/><button disabled={busy} onClick={send}>{busy?"生成中":"发送"}</button></footer>
 <style jsx global>{`body{margin:0}.open-chat{height:100dvh;display:flex;flex-direction:column;background:var(--background,#f8f7f5);color:var(--foreground,#222);font:16px/1.55 system-ui,sans-serif}.open-chat header,.open-chat footer,.open-chat section{padding:14px;display:flex;gap:10px;align-items:center}.open-chat header strong{flex:1}.open-chat article{flex:1;overflow:auto;padding:16px}.open-chat article div{white-space:pre-wrap;margin:16px 0;overflow-wrap:anywhere}.open-chat .user{margin-left:auto;background:#8882;border-radius:16px;padding:12px;max-width:85%;width:fit-content}.open-chat footer textarea{flex:1;border:1px solid #8886;border-radius:14px;padding:12px;font-size:16px;background:transparent}.open-chat button{padding:8px 12px;border:1px solid #8886;border-radius:9px}.open-chat section{flex-wrap:wrap}.open-chat input{display:block;border:1px solid #8886;padding:8px;border-radius:8px}`}</style></main>
}
