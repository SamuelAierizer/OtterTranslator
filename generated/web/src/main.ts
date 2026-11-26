import { createApp } from 'vue';
import { createWebHistory } from 'vue-router';
import App from './App.vue';
import { applyTheme } from './lib/theme';
import { collectFeatures, discoverFeatures } from './shell/features';
import { createAppRouter } from './shell/router';
import './styles.css';

const features = discoverFeatures();
const { nav } = collectFeatures(features);
applyTheme();
createApp(App, { nav }).use(createAppRouter(features, createWebHistory())).mount('#app');
