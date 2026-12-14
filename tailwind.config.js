/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,html}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
      colors: {
        obsidian: '#0B0F17',
        surface: '#131926',
        card: '#192132',
        borderc: '#263147',
        ember: '#F97316',
        mint: '#10B981',
        skyc: '#38BDF8',
        amberc: '#F59E0B',
        rosec: '#F43F5E'
      }
    }
  },
  plugins: []
};
