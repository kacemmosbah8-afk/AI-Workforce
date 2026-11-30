"use client";
import {useEffect,useState} from "react";
import {authClient} from "@/lib/auth/client";
async function api(p:string,o?:RequestInit){const r=await fetch(p,{...o,headers:{"Content-Type":"application/json",...(o?.headers||{})}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"Request failed");return d}
export default function Home(){
const [tab,T]=useState("Overview"),[email,E]=useState(""),[stats,S]=useState<any>({}),[agents,A]=useState<any[]>([]),[products,P]=useState<any[]>([]),[convs,C]=useState<any[]>([]),[orders,O]=useState<any[]>([]),[billing,B]=useState<any>({plans:[]}),[usage,U]=useState<any>({usage:[]}),[agent,G]=useState<any>(null),[conv,V]=useState<any>(null),[messages,M]=useState<any[]>([]),[notice,N]=useState(""),[busy,Q]=useState(false),[an,AN]=useState(""),[ad,AD]=useState(""),[kt,KT]=useState(""),[kx,KX]=useState(""),[pn,PN]=useState(""),[pp,PP]=useState(""),[cn,CN]=useState(""),[cp,CP]=useState(""),[op,OP]=useState(""),[oq,OQ]=useState("1"),[reply,RP]=useState(""),[test,TE]=useState(""),[answer,AW]=useState("");
async function refresh(){const s=await authClient.getSession();E(s.data?.user?.email||"");const paths=["/api/dashboard","/api/agents","/api/products","/api/conversations","/api/orders","/api/billing","/api/usage"];const d=await Promise.all(paths.map(x=>api(x).catch(()=>({}))));S(d[0]);A(d[1].agents||[]);P(d[2].products||[]);C(d[3].conversations||[]);O(d[4].orders||[]);B(d[5]);U(d[6])}
useEffect(()=>{refresh().catc
