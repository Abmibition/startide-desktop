import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {readFileSync} from 'node:fs';
const pkg=JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8'));
export default defineConfig({define:{__APP_VERSION__:JSON.stringify(pkg.version)},plugins:[react()],server:{host:'127.0.0.1'},build:{chunkSizeWarningLimit:900}});
