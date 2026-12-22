"use client";
import {useEffect,useState} from "react";
import {api,message,rupees,type Order} from "../lib/api";
import {Heading,Notice,useResource} from "./common";
const stages=["PLACED","ACCEPTED","PREPARING","OUT_FOR_DELIVERY","DELIVERED"];
export function OrdersPage(){
 const {data,error,loading,reload}=useResource<{orders:Order[]}>("/api/orders");
 const [failure,setFailure]=useState(""),[cancel,setCancel]=useState<string|null>(null);
 const live=data?.orders.some(o=>stages.slice(0,4).includes(o.status));
 useEffect(()=>{if(!live)return;const timer=setInterval(()=>void reload(),15000);return()=>clearInterval(timer)},[live,reload]);
 async function cancelOrder(id:string){try{await api("/api/orders/"+id+"/cancel","POST");setCancel(null);setFailure("");await reload()}catch(e){setFailure(message(e))}}
 return <div className="page-wrap"><Heading kicker="ORDER TRACKING" title="Your orders." desc="Follow your meals from kitchen to doorstep."/><Notice error={error} retry={reload}/><Notice error={failure}/>{loading&&!data&&<p>Loading orders…</p>}{data?.orders.length===0&&<p>No orders yet. Explore restaurants to get started.</p>}
 <div className="order-list">{data?.orders.map(o=><article className="surface order" key={o.id}><div className="line"><h2>{o.restaurantName}</h2><strong>{rupees(o.total)}</strong></div><p>{o.status==="CANCELLED"?"Cancelled":o.minutesRemaining+" min remaining"} · {new Date(o.placedAt).toLocaleString("en-IN")}</p>
 {o.status!=="CANCELLED"&&<ol className="timeline">{stages.map((s,i)=><li key={s} className={i<=stages.indexOf(o.status)?"done":""}>{s.replaceAll("_"," ").toLowerCase()}</li>)}</ol>}
 <p>{o.items.map(l=>l.qty+" × "+l.name).join(" · ")}</p>{o.canCancel&&(cancel===o.id?<div className="button-row"><button onClick={()=>void cancelOrder(o.id)}>Confirm cancellation</button><button className="secondary" onClick={()=>setCancel(null)}>Keep order</button></div>:<button className="secondary" onClick={()=>setCancel(o.id)}>Cancel order</button>)}</article>)}</div></div>
}