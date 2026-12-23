"use client";
import {Clock,Star,Utensils} from "lucide-react";

export type DishOption={dishId:string;name:string;price:number;restaurantId:string;restaurantName:string;etaMinutes:number};
export type RestaurantChoice={id:string;name:string;cuisines:string[];rating:number;etaMinutes:number;isOpen:boolean;matchingDishCount:number};
const record=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"?v as Record<string,unknown>:{};
// Older streams may contain tool results without the dedicated choice events.
export function choicesFromTool(name:string,result:unknown):{restaurants:RestaurantChoice[];options:DishOption[]}|null{
 const data=record(result);
 if(data.error)return null;
 const rows=name==="search_restaurants"&&Array.isArray(data.restaurants)?data.restaurants.map(record):
  name==="get_menu"&&data.restaurant?[record(data.restaurant)]:null;
 if(!rows)return null;
 const restaurants:RestaurantChoice[]=[],options:DishOption[]=[];
 for(const r of rows){
  if(typeof r.id!=="string"||typeof r.name!=="string"||typeof r.etaMinutes!=="number")continue;
  const dishes=name==="get_menu"?data.dishes:r.matchingDishes;
  if(name==="search_restaurants"&&restaurants.length<8)restaurants.push({
   id:r.id,name:r.name,cuisines:Array.isArray(r.cuisines)?r.cuisines.filter((c):c is string=>typeof c==="string"):[],
   rating:typeof r.rating==="number"?r.rating:0,etaMinutes:r.etaMinutes,isOpen:r.isOpen===true,
   matchingDishCount:Array.isArray(dishes)?dishes.length:0
  });
  if(r.isOpen!==true||!Array.isArray(dishes))continue;
  for(const raw of dishes){
   const d=record(raw);
   if(d.allowedForUser!==true||d.available!==true||typeof d.id!=="string"||typeof d.name!=="string"||typeof d.price!=="number")continue;
   options.push({dishId:d.id,name:d.name,price:d.price,restaurantId:r.id,restaurantName:r.name,etaMinutes:r.etaMinutes});
  }
 }
 return {restaurants,options:options.sort((a,b)=>a.price-b.price).slice(0,6)};
}
export function GenieChoices({restaurants,options,busy,send}:{restaurants:RestaurantChoice[];options:DishOption[];busy:boolean;send:(text:string)=>void}){
 return <div className="genie-choices">
  {restaurants.length>0&&<section aria-label="Restaurant choices"><h3>Restaurants</h3><div className="choice-grid">
   {restaurants.map(r=><button type="button" className={"choice-card"+(!r.isOpen?" blocked":"")} key={r.id} aria-label={`${r.name}, ${r.cuisines.join(", ")}, rated ${r.rating}, ${r.etaMinutes} minutes, ${r.isOpen?"Open, view menu":"Closed"}`} disabled={busy||!r.isOpen} onClick={()=>send("show menu "+r.id)}>
    <strong>{r.name}</strong><span>{r.cuisines.join(", ")}</span><span className="choice-meta"><Star size={14}/> {r.rating} <Clock size={14}/> {r.etaMinutes} min</span>
    <span>{r.isOpen?"View menu":"Closed"}</span>
   </button>)}
  </div></section>}
  {options.length>0&&<section aria-label="Dish choices"><h3>Dishes</h3><div className="choice-grid">
   {options.map(d=><article className="choice-card" key={d.dishId}><strong>{d.name}</strong><span><Utensils size={14}/> {d.restaurantName}</span>
    <span className="choice-meta">₹{d.price.toLocaleString("en-IN")} <Clock size={14}/> {d.etaMinutes} min</span>
    <button type="button" className="secondary" disabled={busy} onClick={()=>send("add "+d.dishId)} aria-label={"Add "+d.name+" to cart"}>Add to cart</button>
   </article>)}
  </div></section>}
 </div>
}
