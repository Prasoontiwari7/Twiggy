"use client";
import Link from "next/link";
import {usePathname,useRouter} from "next/navigation";
import {useSyncExternalStore} from "react";
import {Sparkles,LogOut} from "lucide-react";
import {token} from "../lib/api";
export function Shell({children}:{children:React.ReactNode}) {
 const path=usePathname(),router=useRouter(); const signed=useSyncExternalStore(()=>()=>{},()=>!!token(),()=>false);

 return <><header className="site-header"><Link className="brand" href="/"><span className="brand-icon">âœ³</span>twiggy<span className="brand-dot">.</span></Link>
 <nav aria-label="Main navigation">{[["/search","Discover"],["/genie","Genie"],["/orders","Orders"],["/profile","Profile"]].map(([href,label])=><Link key={href} className={path.startsWith(href)?"active":""} href={href}>{label}</Link>)}</nav>
 <div className="header-actions">{signed?<button className="quiet" onClick={()=>{localStorage.removeItem("twiggy_token");router.push("/login")}}><LogOut size={16}/> Sign out</button>:<Link className="quiet" href="/login">Log in</Link>}<Link className="primary compact" href="/genie"><Sparkles size={17}/> Ask Genie</Link></div></header>
 <main>{children}</main><footer className="site-footer"><span>âœ³ &nbsp; Twiggy Genie</span><span>Made for the joy of eating.</span></footer></>;
}