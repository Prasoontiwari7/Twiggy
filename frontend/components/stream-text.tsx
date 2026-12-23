"use client";
import {useEffect,useRef,useState} from "react";

export function StreamText({text,active}:{text:string;active:boolean}){
 const [shown,setShown]=useState(text);
 const count=useRef(text.length);
 useEffect(()=>{
  const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if(!active||reduced){count.current=text.length;setShown(text);return}
  let frame=0;
  const tick=()=>{
   count.current=Math.min(text.length,count.current+Math.max(1,Math.ceil((text.length-count.current)/8)));
   setShown(text.slice(0,count.current));
   if(count.current<text.length)frame=requestAnimationFrame(tick);
  };
  frame=requestAnimationFrame(tick);
  return()=>cancelAnimationFrame(frame);
 },[text,active]);
 return <>{shown}</>;
}
