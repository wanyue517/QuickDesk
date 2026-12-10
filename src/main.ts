import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import SelectionToolbarApp from './SelectionToolbarApp.vue'
import './styles/main.css'

const params = new URLSearchParams(window.location.search)
const isSelectionToolbar = params.get('mode') === 'selection-toolbar'

if (isSelectionToolbar) {
  document.documentElement.classList.add('qd-transparent-window')
}

const app = createApp(isSelectionToolbar ? SelectionToolbarApp : App)
app.use(createPinia())
app.mount('#app')
