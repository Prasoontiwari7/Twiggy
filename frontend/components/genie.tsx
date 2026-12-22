"use client";
import {useRef,useState,useEffect} from "react";
import {Sparkles,Send,ShoppingBag} from "lucide-react";
import {api,request,message,rupees,type Cart,type Preview} from "../lib/api";
import {Heading,Notice} from "./common";
import {CartContents} from "./discover";
type ChatMessage={role:"user"|"assistant";content:string};
type Trace={name:string;args?:unknown;result?:unknown};
type Event=
 |{type:"text";delta?:string}
 |{type:"tool_call";name?:string;args?:unknown}
 |{type:"tool_result";name?:string;result?:unknown}
 |{type:"cart";cart?:Cart}
 |{type:"error";message?:string}
 |{type:"done"};
function previewFrom(value:unknown):Preview|null {
 if(!value||typeof value!=="object")return null;
 const v=value as Record<string,unknown>;
 return typeof v.confirmationId==="string"&&typeof v.expiresAt==="string"&&typeof v.restaurantId==="string"&&typeof v.restaurantName==="string"&&Array.isArray(v.items)&&typeof v.total==="number"&&typeof v.etaMinutes==="number"&&typeof v.requiresHighValueConfirmation==="boolean"&&typeof v.highValueThreshold==="number"&&typeof v.overProfileBudget==="boolean"&&typeof v.note==="string"?v as unknown as Preview:null;
}
export function GeniePage(){
 const [messages,setMessages]=useState<ChatMessage[]>([]),[input,setInput]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[cart,setCart]=useState<Cart|null>(null),[trace,setTrace]=useState<Trace[]>([]),[preview,setPreview]=useState<Preview|null>(null);
 const field=useRef<HTMLTextAreaElement>(null),bottom=useRef<HTMLDivElement>(null);
 useEffect(()=>{api<{cart:Cart}>("/api/cart").then(r=>setCart(r.cart)).catch(e=>setError(message(e)))},[]);
 useEffect(()=>{bottom.current?.scrollIntoView({block:"nearest"})},[messages]);
 async function send(text:string){
  const content=text.trim();if(!content||busy)return;
  const next=[...messages,{role:"user" as const,content}];
  if(next.length>40){setError("Start a new conversation to continue.");return}
  setMessages([...next,{role:"assistant",content:""}]);setInput("");setBusy(true);setError("");setTrace([]);setPreview(null);
  function event(ev:Event){
   if(ev.type==="done")return;
   if(ev.type==="text")setMessages(old=>{const copy=[...old];const last=copy[copy.length-1];if(last?.role==="assistant")copy[copy.length-1]={...last,content:last.content+(ev.delta||"")};return copy});
   if(ev.type==="tool_call")setTrace(t=>[...t,{name:ev.name||"Tool",args:ev.args}]);
   if(ev.type==="tool_result"){setTrace(t=>{const c=[...t];const i=c.findLastIndex(x=>x.name===ev.name&&x.result===undefined);if(i>=0)c[i]={...c[i],result:ev.result};else c.push({name:ev.name||"Tool",result:ev.result});return c});if(ev.name==="preview_order")setPreview(previewFrom(ev.result))}
   if(ev.type==="cart"&&ev.cart)setCart(ev.cart);
   if(ev.type==="error")setError(ev.message||"Genie could not complete the request.");
  }
  try{
   const response=await request("/api/genie/chat",{method:"POST",body:JSON.stringify({messages:next})});
   if(!response.body)throw new Error("The stream was unavailable.");
   const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="";
   const parseFrame=(frame:string)=>{const payload=frame.split("\n").filter(line=>line.startsWith("data: ")).map(line=>line.slice(6)).join("\n");if(!payload)return;
    try{event(JSON.parse(payload) as Event)}catch{setError("A Genie stream event could not be read.")}};
   for(;;){const {done,value}=await reader.read();buffer+=decoder.decode(value,{stream:!done});let boundary=buffer.indexOf("\n\n");
    while(boundary>=0){parseFrame(buffer.slice(0,boundary));buffer=buffer.slice(boundary+2);boundary=buffer.indexOf("\n\n")}
    if(done){if(buffer.trim())parseFrame(buffer);break}
   }
  }catch(e){setError(message(e))}finally{setBusy(false);setMessages(old=>old.filter(m=>m.content.trim().length>0));}
 }
 return <div className="page-wrap"><Heading kicker="PERSONAL FOOD CONCIERGE" title="Ask Genie." desc="Describe your craving, dietary needs or budget. Review the order before confirming."/>
 <div className="genie-layout"><section className="surface chat"><div className="panel-title"><Sparkles size={21}/> Genie conversation <button className="quiet" disabled={busy} onClick={()=>{setMessages([]);setTrace([]);setPreview(null);setError("")}}>New chat</button></div>
 <div className="chat-log" aria-live="polite">{messages.length===0&&<div className="welcome"><Sparkles size={30}/><h2>What sounds good?</h2><p>Try asking for a vegetarian dinner within your budget.</p><button className="secondary" onClick={()=>setInput("order a veg dinner under 350 in Bengaluru")}>Use suggested prompt</button></div>}
 {messages.map((m,i)=><div key={i} className={"bubble "+m.role}><small>{m.role==="user"?"YOU":"GENIE"}</small><p>{m.content||(busy?"Thinking…":"")}</p></div>)}
 {preview&&<div className="preview"><h3>Order preview</h3>{preview.items.map(l=><div className="line" key={l.dishId}><span>{l.qty} × {l.name}</span><span>{rupees(l.lineTotal)}</span></div>)}<div className="line total"><strong>{rupees(preview.total)}</strong><span>{preview.etaMinutes} min</span></div><p>{preview.note}</p><div className="button-row"><button className="primary" disabled={busy} onClick={()=>void send(preview.requiresHighValueConfirmation?"yes, I approve "+rupees(preview.total):"yes")}>{preview.requiresHighValueConfirmation?"I approve "+rupees(preview.total):"Yes, place order"}</button><button className="secondary" onClick={()=>field.current?.focus()}>Change</button></div></div>}
 <div ref={bottom}/></div><Notice error={error}/><form className="composer" onSubmit={e=>{e.preventDefault();void send(input)}}><label htmlFor="genie-input">Message Genie</label><div><textarea id="genie-input" ref={field} value={input} onChange={e=>setInput(e.target.value)} maxLength={4000} placeholder="Ask for a meal…"/><button className="primary" disabled={busy||!input.trim()} aria-label="Send message"><Send size={18}/></button></div></form></section>
 <aside><div className="surface cart"><div className="panel-title"><ShoppingBag size={20}/> Live cart</div>{cart?<><CartContents cart={cart}/>{cart.items.map(l=><button className="quiet" key={l.dishId} disabled={busy} onClick={async()=>{try{setCart((await api<{cart:Cart}>("/api/cart/items/"+l.dishId,"DELETE")).cart);setPreview(null)}catch(e){setError(message(e))}}}>Remove {l.name}</button>)}</>:<p>Cart unavailable.</p>}</div>
 <div className="surface trace"><h3>Tool activity</h3>{trace.length===0?<p>Tool calls appear here as Genie works.</p>:trace.map((t,i)=><details key={i}><summary>{t.name} {t.result===undefined?"· running":"· complete"}</summary><pre>{JSON.stringify({args:t.args,result:t.result},null,2)}</pre></details>)}</div></aside></div></div>
}