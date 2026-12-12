import '@fontsource/courier-prime/400.css';
import '@fontsource/courier-prime/400-italic.css';
import '@fontsource/courier-prime/700.css';
import 'prosemirror-view/style/prosemirror.css';
import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';

document.documentElement.dataset.theme = localStorage.getItem('theme') === 'light' ? 'light' : 'dark';
mount(App, { target: document.body });
