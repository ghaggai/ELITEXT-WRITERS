import {defineConfig} from "vite";import react from "@vitejs/plugin-react";import {resolve} from "node:path";import {fileURLToPath} from "node:url";
const page=(name:string)=>resolve(fileURLToPath(new URL("./"+name,import.meta.url)));
export default defineConfig({plugins:[react()],clearScreen:false,server:{port:1420,strictPort:true},build:{rollupOptions:{input:{desktop:page("index.html"),web:page("web.html"),onboarding:page("onboard.html"),portal:page("portal.html"),passwordReset:page("password-reset.html")}}},test:{include:["src/**/*.test.{ts,tsx}"]}});
