import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import displayScale from './lib/postcss-display-scale.js';

export default { plugins: [tailwindcss, autoprefixer, displayScale] };
