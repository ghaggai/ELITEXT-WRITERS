import {createContext,useContext} from "react";
export const Ctx=createContext<any>(null);
export const useC=()=>useContext(Ctx);
