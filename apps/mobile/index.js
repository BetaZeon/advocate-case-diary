// Custom entry: install polyfills (URL, crypto) before expo-router evaluates any route module.
import './src/polyfills';
// Background task definitions must run at module scope on every JS start (also headless background runs).
import './src/jobs';
import 'expo-router/entry';
