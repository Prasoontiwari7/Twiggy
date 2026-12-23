"use client";
import {Canvas,useFrame} from "@react-three/fiber";
import {Float,ContactShadows,OrbitControls} from "@react-three/drei";
import {useEffect,useRef,useState} from "react";
import type {Group} from "three";
import {BowlFallback} from "./bowl-fallback";
function Bowl({active}:{active:boolean}) {
 const ref=useRef<Group>(null);
 useFrame((_,dt)=>{if(ref.current && active) ref.current.rotation.y+=dt*.15});
 return <group ref={ref} rotation={[.12,0,-.12]}>
 <mesh position={[0,-.22,0]} castShadow><latheGeometry args={[Array.from({length:25},(_,i)=>{const t=i/24;return {x:.28+.84*Math.sin(t*Math.PI/2),y:-.5+.58*t} as import("three").Vector2})]}/><meshStandardMaterial color="#e8a979" side={2} roughness={.32}/></mesh>
 <mesh position={[0,-.13,0]} rotation={[Math.PI/2,0,0]}><torusGeometry args={[1.12,.055,16,96]}/><meshStandardMaterial color="#ffe0af"/></mesh>
 <mesh position={[0,-.2,0]}><cylinderGeometry args={[1.04,.95,.05,64]}/><meshStandardMaterial color="#d39742"/></mesh>
 {Array.from({length:80},(_,i)=>{const a=i*2.39996,r=.96*Math.sqrt((i+.5)/80);return <mesh key={i} position={[r*Math.cos(a),-.14+.03*Math.sin(i*3),r*Math.sin(a)]} rotation={[0,i*.9,0]} scale={[.045,.033,.105]}><sphereGeometry args={[1,8,6]}/><meshStandardMaterial color={i%3===0?"#eaa64f":"#f6d88e"}/></mesh>})}
 {Array.from({length:14},(_,i)=>{const a=i*2.39996,r=.77*Math.sqrt((i+.5)/14);return <mesh key={i} position={[r*Math.cos(a),-.045,r*Math.sin(a)]} rotation={[.1,i,.2]}><dodecahedronGeometry args={[.11,0]}/><meshStandardMaterial color={["#e4582f","#539357","#f7bf62"][i%3]}/></mesh>})}
 <group position={[.02,.03,.02]} rotation={[.2,0,.3]}>{[0,1,2,3].map(i=><mesh key={i} position={[.12*Math.cos(i*1.57),0,.12*Math.sin(i*1.57)]} rotation={[0,i*1.57,.3]} scale={[.08,.035,.2]}><sphereGeometry args={[1,12,8]}/><meshStandardMaterial color="#287447"/></mesh>)}</group>
 </group>;
}
export function FoodScene() {
 const container=useRef<HTMLDivElement>(null); const [visible,setVisible]=useState(true),[fallback,setFallback]=useState(true);
 useEffect(()=>{const motion=window.matchMedia("(prefers-reduced-motion: reduce)"); const canvas=document.createElement("canvas");let supported=false;try{supported=!!canvas.getContext("webgl2")}catch{}
 const update=()=>setFallback(!supported||motion.matches||window.innerWidth<600);update(); motion.addEventListener("change",update);window.addEventListener("resize",update);
 const observer=new IntersectionObserver(([entry])=>setVisible(entry.isIntersecting));if(container.current)observer.observe(container.current);
 return()=>{observer.disconnect();motion.removeEventListener("change",update);window.removeEventListener("resize",update)}},[]);
 return <div className="food-scene" ref={container} aria-label="Illustrated bowl of colorful food">{fallback?<BowlFallback/>:<Canvas frameloop={visible?"always":"never"} camera={{position:[2.4,2.5,3.5],fov:38}} dpr={[1,1.5]}><ambientLight intensity={1.8}/><directionalLight position={[1,4,3]} intensity={3} color="#fff1d9"/><Float speed={1.5} rotationIntensity={.12} floatIntensity={.35}><Bowl active={visible}/></Float><ContactShadows position={[0,-.85,0]} opacity={.35} scale={5} blur={2.5}/><OrbitControls enableZoom={false} enablePan={false} minPolarAngle={.5} maxPolarAngle={1.4}/></Canvas>}</div>;
}
