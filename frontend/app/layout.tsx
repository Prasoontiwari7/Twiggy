import type { Metadata } from "next";
import "./globals.css";
import { Shell } from "../components/shell";
export const metadata: Metadata = { title: "Twiggy Genie — Food, found beautifully", description: "Discover meals that fit your taste with a personal food concierge." };
export default function Layout({children}:{children:React.ReactNode}) {return <html lang="en"><body><Shell>{children}</Shell></body></html>}