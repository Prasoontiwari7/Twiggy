"use client";
import {useState} from "react";
import {useRouter} from "next/navigation";
import Link from "next/link";
import {api,message,notifyAccountChange,type User} from "../lib/api";
import {Heading,Notice,useCities,useResource} from "./common";
export function Auth({signup=false}:{signup?:boolean}) {
 const router=useRouter();const [error,setError]=useState(""),[busy,setBusy]=useState(false);
 async function submit(e:React.FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError("");const f=new FormData(e.currentTarget);
 try{const result=await api<{token:string}>("/api/auth/"+(signup?"signup":"login"),"POST",{email:f.get("email"),password:f.get("password"),...(signup?{name:f.get("name")}:{})});localStorage.setItem("twiggy_token",result.token);notifyAccountChange();const {user}=await api<{user:User}>("/api/me");router.replace(user.profile.city?"/genie":"/profile")}catch(e){setError(message(e))}finally{setBusy(false)}}
 return <div className="narrow"><Heading kicker="YOUR ACCOUNT" title={signup?"Join Twiggy":"Welcome back"} desc={signup?"Create your food concierge profile.":"Log in to explore your food recommendations."}/><form className="surface form" onSubmit={submit}>
 {signup&&<label>Full name<input name="name" required autoComplete="name"/></label>}<label>Email<input name="email" type="email" required autoComplete="email"/></label><label>Password<input name="password" type="password" required minLength={8} autoComplete={signup?"new-password":"current-password"}/></label><Notice error={error}/><button className="primary" disabled={busy}>{busy?"Please wait…":signup?"Create account":"Log in"}</button></form><p className="subtle">{signup?"Already have an account? ":"New to Twiggy? "}<Link href={signup?"/login":"/signup"}>{signup?"Log in":"Sign up"}</Link></p></div>
}
export function ProfilePage(){
 const router=useRouter();
 const {data,error,loading,reload}=useResource<{user:User}>("/api/me");
 const {cities,citiesError,citiesLoading,reload:reloadCities}=useCities();
 const [selectedCity,setSelectedCity]=useState<string>();
 const [failure,setFailure]=useState(""),[busy,setBusy]=useState(false);
 async function submit(e:React.FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setFailure("");const f=new FormData(e.currentTarget);
 const location=f.get("lat")&&f.get("lng")?{lat:Number(f.get("lat")),lng:Number(f.get("lng"))}:undefined;
 try{await api("/api/me/profile","PUT",{city:f.get("city"),diet:f.get("diet"),budget:Number(f.get("budget")),allergens:String(f.get("allergens")).split(",").map(s=>s.trim()).filter(Boolean),address:f.get("address"),location});router.replace("/genie");}catch(e){setFailure(message(e))}finally{setBusy(false)}}
 const p=data?.user.profile;
 const cityOptions=cities;
 const cityLoadError=citiesError||(!citiesLoading&&cities.length===0?"No cities are available yet. Please try again later.":"");
 return <div className="narrow"><Heading kicker="YOUR PREFERENCES" title="Food profile" desc="Tell us what matters at your table."/><Notice error={error} retry={reload}/><Notice error={cityLoadError} retry={reloadCities}/>{loading&&!p&&<p>Loading profile…</p>}{p&&<form className="surface form" onSubmit={submit}>
 <label>City<select name="city" required value={selectedCity??(p.city&&cities.includes(p.city)?p.city:"")} onChange={e=>setSelectedCity(e.target.value)} disabled={citiesLoading||Boolean(citiesError)||cities.length===0}><option value="" disabled>Select a city</option>{cityOptions.map(city=><option key={city} value={city}>{city}</option>)}</select></label><label>Diet<select name="diet" defaultValue={p.diet}>{["veg","nonveg","jain","eggetarian"].map(d=><option key={d} value={d}>{d}</option>)}</select></label>
 <label>Allergens (comma separated)<input name="allergens" defaultValue={p.allergens.join(", ")}/></label><label>Budget in ₹<input name="budget" type="number" min="0" required defaultValue={p.budget}/></label><label>Delivery address (optional)<input name="address" defaultValue={p.address||""}/></label>
 <div className="columns"><label>Latitude (optional)<input name="lat" type="number" step="any" min="-90" max="90" defaultValue={p.location?.lat}/></label><label>Longitude (optional)<input name="lng" type="number" step="any" min="-180" max="180" defaultValue={p.location?.lng}/></label></div><Notice error={failure}/><button className="primary" disabled={busy||citiesLoading||Boolean(cityLoadError)}>Save profile</button></form>}</div>
}
