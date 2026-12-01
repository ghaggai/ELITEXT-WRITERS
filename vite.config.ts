import {defineConfig} from "vite";import react from "@vitejs/plugin-react";import {resolve} from "node:path";
export default defineConfig({plugins:[react()],clearScreen:false,server:{port:1420,strictPort:true},build:{rollupOptions:{input:{desktop:resolve(__dirname,"index.html"),web:resolve(__dirname,"web.html")}}},test:{include:["src/**/*.test.{ts,tsx}"]}});
