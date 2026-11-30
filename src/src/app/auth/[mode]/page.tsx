"use client";
import {useState} from "react";
import {useParams} from "next/navigation";
import {authClient} from "@/lib/auth/client";
export default function AuthPage(){
 const {mode}=useParams<{mode:string}>();const signup=mode==="sign-up";const [email,setEmail]=useState(""),[password,setPassword]=useState(""),[name,setName]=useState(""),[otp,setOtp]=useState(""),[step,setStep]=useState<"form"|"verify">("form"),[busy,setBusy]=useState(false),[error,setError]=useState(""),[info,setInfo]=useState("");
 async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);setError("");setInfo("");try{
 if(step==="verify"){const r=await authClient.emailOtp.verifyEmail({email,otp});if(r.error)throw new Error(r.error.message);setInfo("Email verified. Signing you in...");const login=await authClient.signIn.email({email,password});if(login.error)throw new Error(login.error.message);location.href="/";return;}
 if(signup){const r=await authClient.signUp.email({email,password,name});if(r.error)throw new Error(r.error.message);setStep("verify");setInfo("A verification code has been sent to your email.");}
 else{const r=await authClient.signIn.email({email,password});if(r.error)throw new Error(r.error.message);location.href="/";}
 }catch(e){setError(e instanceof Error?e.message:"Authentication failed");}finally{setBusy(false)}}
 return <div className="authwrap"><div className="authcard"><div className="brand authbrand"><span className="mark">✦</span>AI Workforce</div><div classNam
