// Custom entry: install polyfills (URL, crypto) before expo-router evaluates any route module.
import './src/polyfills';
import 'expo-router/entry';
