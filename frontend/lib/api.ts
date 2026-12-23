export class ApiError extends Error {
  constructor(public code:string, message:string, public status:number) { super(message); }
}
export const base = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/$/,"");
export function token() { return typeof window === "undefined" ? null : localStorage.getItem("twiggy_token"); }
export function notifyAccountChange() {
 if (typeof window !== "undefined") window.dispatchEvent(new Event("twiggy-account-change"));
}
export function subscribeAccount(listener:()=>void) {
 window.addEventListener("twiggy-account-change",listener);
 window.addEventListener("storage",listener);
 return ()=>{window.removeEventListener("twiggy-account-change",listener);window.removeEventListener("storage",listener)};
}
export async function request(path:string, options:RequestInit = {}) {
 const headers = new Headers(options.headers);
 headers.set("Content-Type","application/json");
 const t=token(); if(t) headers.set("Authorization","Bearer "+t);
 let response:Response;
 try { response=await fetch(base+path,{...options,headers,cache:"no-store"}); }
 catch { throw new ApiError("offline","The food service is unreachable. Please try again.",0); }
 if(response.status===401 && typeof window!=="undefined" && !path.startsWith("/api/auth/")) {
  localStorage.removeItem("twiggy_token"); window.location.assign("/login");
 }
 if(!response.ok) {
  const data=await response.json().catch(()=>({}));
  const messages:Record<string,string>={service_unavailable:"The database is starting. Please retry shortly.",llm_not_configured:"Genie is not set up on the server yet.",confirmation_required:"Your preview is out of date. Preview again.",confirmation_expired:"Your preview expired. Preview again.",confirmation_used:"Your preview was already used. Preview again.",cart_changed:"Your cart changed. Preview again.",high_value_unacknowledged:"Please approve the total first."};
  throw new ApiError(data.error||"request_failed",data.message||messages[data.error]||"Something went wrong. Please try again.",response.status);
 }
 return response;
}
export async function api<T>(path:string,method="GET",body?:unknown):Promise<T> {
 return (await request(path,{method,body:body===undefined?undefined:JSON.stringify(body)})).json();
}
export type Profile={diet:string;allergens:string[];budget:number;city?:string;address?:string;location?:{lat:number;lng:number}};
export type User={id:string;name:string;email:string|null;isEval:boolean;profile:Profile;createdAt:string};
export type Restaurant={id:string;name:string;cuisines:string[];city:string;isVeg:boolean;rating:number;isOpen:boolean;prepTimeMinutes:number;etaMinutes:number;description:string};
export type Dish={id:string;restaurantId:string;name:string;category:string;price:number;isVeg:boolean;isJain:boolean;isEggetarian:boolean;spiceLevel:number;allergens:string[];prepTimeMinutes:number;available:boolean;rating:number|null;allowedForUser:boolean;blockedReason:string|null};
export type Line={dishId:string;name:string;price:number;qty:number;lineTotal:number};
export type Cart={restaurantId:string|null;restaurantName:string|null;items:Line[];itemCount:number;total:number};
export type Preview={confirmationId:string;expiresAt:string;restaurantId:string;restaurantName:string;items:Line[];total:number;etaMinutes:number;requiresHighValueConfirmation:boolean;highValueThreshold:number;overProfileBudget:boolean;note:string};
export type Order={id:string;restaurantId:string;restaurantName:string;items:Line[];total:number;etaMinutes:number;status:string;placedAt:string;cancelledAt:string|null;minutesRemaining:number;canCancel:boolean};
export const rupees=(n:number)=>"₹"+Number(n||0).toLocaleString("en-IN");
export function message(e:unknown) { return e instanceof Error?e.message:"Something went wrong."; }
