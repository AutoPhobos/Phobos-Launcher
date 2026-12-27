import '@fontsource/jersey-10/latin.css'
import '@fontsource/jersey-10/latin-ext.css'
import '@fontsource-variable/funnel-sans/index.css'
import '@fontsource-variable/martian-mono/standard.css'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { connect } from './store.ts'
import './styles.css'

await connect()
createRoot(document.getElementById('root')!).render(<App />)
