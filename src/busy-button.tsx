/** A button that reacts at once: it shows it is working, ignores repeat clicks until the
 * action finishes, and briefly marks itself done when a record was saved. */
import React,{forwardRef,useEffect,useRef,useState} from "react";
import {activity} from "./activity";

type Props=Omit<React.ButtonHTMLAttributes<HTMLButtonElement>,"onClick">&{onClick?:(e:React.MouseEvent<HTMLButtonElement>)=>unknown};

export const Btn=forwardRef<HTMLButtonElement,Props>(function Btn({onClick,className,children,...rest},ref){
 const [state,setState]=useState<""|"busy"|"done">("");
 const running=useRef(false),mounted=useRef(true),timer=useRef<ReturnType<typeof setTimeout>>();
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;clearTimeout(timer.current)}},[]);
 const click=(e:React.MouseEvent<HTMLButtonElement>)=>{
  if(running.current){e.preventDefault();e.stopPropagation();return;}
  const writes=activity.writes,errors=activity.errors;
  const result=onClick?.(e) as any;
  if(!result||typeof result.then!=="function")return;
  running.current=true;clearTimeout(timer.current);setState("busy");
  const finish=(ok:boolean)=>{
   running.current=false;
   if(!mounted.current)return;
   const saved=ok&&activity.writes>writes&&activity.errors===errors;
   setState(saved?"done":"");
   if(saved)timer.current=setTimeout(()=>setState(""),1200);
  };
  result.then(()=>finish(true),(error:unknown)=>{finish(false);return Promise.reject(error);});
 };
 return <button ref={ref} {...rest} className={[className,state].filter(Boolean).join(" ")||undefined} aria-busy={state==="busy"||undefined} onClick={click}>{children}</button>;
});
