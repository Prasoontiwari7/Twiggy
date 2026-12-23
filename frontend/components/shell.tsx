"use client";
import Link from "next/link";
import {usePathname,useRouter} from "next/navigation";
import {useSyncExternalStore} from "react";
import {Sparkles,LogOut} from "lucide-react";
import {token,subscribeAccount,notifyAccountChange} from "../lib/api";
export function Shell({children}:{children:React.ReactNode}) {
 const path=usePathname(),router=useRouter(); const signed=useSyncExternalStore(subscribeAccount,()=>!!token(),()=>false);

 return <><header className="site-header"><Link className="brand" href="/" aria-label="Twiggy home"><span className="brand-icon" aria-hidden="true"><svg viewBox="0 0 32 32" width="25" height="25" fill="none"><path d="M16 3v26M3 16h26M7 7l18 18M25 7 7 25" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round"/></svg></span>twiggy<span className="brand-dot">.</span></Link>
 <nav aria-label="Main navigation">{[["/search","Discover"],["/genie","Genie"],["/orders","Orders"],["/profile","Profile"]].map(([href,label])=>{const active=path.startsWith(href)||(href==="/search"&&path.startsWith("/restaurants/"));return <Link key={href} aria-current={active?"page":undefined} className={active?"active":""} href={href}>{label}</Link>})}</nav>
 <div className="header-actions">{signed?<button className="quiet" onClick={()=>{localStorage.removeItem("twiggy_token");notifyAccountChange();router.push("/login")}}><LogOut size={16}/> Sign out</button>:<Link className="quiet" href="/login">Log in</Link>}<Link className="primary compact" href="/genie"><Sparkles size={17}/> Ask Genie</Link></div></header>
 <main key={path} className="page-enter">{children}</main><footer className="site-footer"><span>✳ &nbsp; Twiggy Genie</span><span>Made for the joy of eating.</span></footer></>;
}
