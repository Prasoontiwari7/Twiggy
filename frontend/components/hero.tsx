"use client";
import dynamic from "next/dynamic";
import {BowlFallback} from "./bowl-fallback";
const FoodScene=dynamic(()=>import("./scene").then(m=>m.FoodScene),{ssr:false,loading:()=> <BowlFallback/>});
export function HeroScene(){return <div className="scene-panel"><div className="scene-grid"/><div className="scene-label">✳ &nbsp; THE DAILY BOWL</div><FoodScene/><div className="scene-caption">01 / 03 <span>Drag to explore ↗</span></div></div>}
export function CartScene(){return <div className="cart-scene" aria-hidden="true"><FoodScene/></div>}
