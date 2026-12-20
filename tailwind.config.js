/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,html}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['Plus Jakarta Sans', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace']
      },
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
      },
      boxShadow: {
        glowEmber: '0 0 28px -6px rgba(249, 115, 22, 0.35)',
        glowMint: '0 0 28px -6px rgba(16, 185, 129, 0.32)'
      },
      keyframes: {
        pulseGlow: {
          '0%, 100%': { opacity: '0.75', transform: 'scale(1)' },
          '50%': { opacity: '1', transform: 'scale(1.06)' }
        },
        scanRadar: {
          '0%': { transform: 'translateX(-100%)' },
          '100%': { transform: 'translateX(200%)' }
        }
      },
      animation: {
        pulseGlow: 'pulseGlow 2.4s ease-in-out infinite',
        scanRadar: 'scanRadar 1.3s ease-in-out infinite'
      }
    }
  },
  plugins: []
};
