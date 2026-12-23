"use client";
import {useEffect,useState,useCallback} from "react";
import {api,message} from "../lib/api";
export function useCities() {
 const [cities,setCities]=useState<string[]>([]),[error,setError]=useState(""),[loading,setLoading]=useState(true);
 const reload=useCallback(async()=>{
  setLoading(true);setError("");
  try{const result=await api<{cities:string[]}>("/api/cities");setCities(result.cities)}
  catch(e){setError(message(e))}
  finally{setLoading(false)}
 },[]);
 useEffect(()=>{void reload()},[reload]);
 return {cities,citiesError:error,citiesLoading:loading,reload};
}
export function useResource<T>(path:string|null) {
 const [data,setData]=useState<T|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(!!path);
 const reload=useCallback(async()=>{if(!path)return;setLoading(true);setError("");try{setData(await api<T>(path))}catch(e){setError(message(e))}finally{setLoading(false)}},[path]);
 useEffect(()=>{const timer=setTimeout(()=>void reload(),0);return()=>clearTimeout(timer)},[reload]);
 return {data,error,loading,reload,setData,setError};
}
export function Notice({error,retry}:{error:string;retry?:()=>void}){return error?<div role="alert" className="notice">{error}{retry&&<button className="text-button" onClick={retry}>Try again</button>}</div>:null}
export function Heading({kicker,title,desc}:{kicker:string;title:string;desc?:string}){return <div className="page-heading"><div className="eyebrow"><span/>{kicker}</div><h1>{title}</h1>{desc&&<p>{desc}</p>}</div>}