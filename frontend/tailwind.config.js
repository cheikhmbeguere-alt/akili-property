/** @type {import('tailwindcss').Config} */
// Charte graphique AKILI v1.0 (octobre 2026).
// Les palettes Tailwind historiques (gray, stone, slate, red, green, amber,
// yellow, orange, blue) sont ramenées sur les neutres et les couleurs de statut
// de la charte : aucune classe existante ne peut plus sortir de la palette.
const neutral = {
  0: '#FFFFFF',
  50: '#F8F5EC',
  100: '#F2F2F2',
  200: '#E5E5E5',
  300: '#CFCFCF',
  400: '#A3A3A3',
  500: '#6B6B6B',
  600: '#4A4A4A',
  700: '#2B2B2B',
  800: '#1A1A1A',
  900: '#111111',
  950: '#000000',
  1000: '#000000',
}
const gris = { ...neutral, 50: '#FAFAFA' }
const statut = (fond, texte) => ({
  50: fond, 100: fond, 200: fond, 300: texte, 400: texte, 500: texte,
  600: texte, 700: texte, 800: texte, 900: texte, 950: texte,
})
const succes = statut('#E3F1E8', '#2E7D4F')
const attention = statut('#FBEBD6', '#B26A00')
const erreur = statut('#F8E3E1', '#B3261E')
const info = statut('#E2EBF6', '#1F5FA8')

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        akili: { gold: '#AF9500', black: '#000000', ivory: '#F8F5EC', text: '#111111', muted: '#6B6B6B', border: '#E5E5E5' },
        gold: {
          50: '#FBF8EC', 100: '#F5EDCC', 200: '#E9DA99', 300: '#D9C25C', 400: '#C4AA26',
          500: '#AF9500', 600: '#947E00', 700: '#756400', 800: '#574A00', 900: '#383000',
        },
        neutral,
        gray: gris, slate: gris, stone: gris, zinc: gris,
        success: { DEFAULT: '#2E7D4F', bg: '#E3F1E8' },
        warning: { DEFAULT: '#B26A00', bg: '#FBEBD6' },
        error: { DEFAULT: '#B3261E', bg: '#F8E3E1' },
        info: { DEFAULT: '#1F5FA8', bg: '#E2EBF6' },
        green: succes, emerald: succes,
        amber: attention, yellow: attention, orange: attention,
        red: erreur, rose: erreur,
        blue: info, sky: info, indigo: info,
      },
      fontFamily: {
        heading: ['Poppins', 'Helvetica Neue', 'Arial', 'sans-serif'],
        sans: ['Inter', 'Helvetica Neue', 'Arial', 'sans-serif'],
      },
      borderRadius: { sm: '2px', DEFAULT: '4px', md: '4px', lg: '4px', xl: '4px', '2xl': '4px', '3xl': '4px' },
      boxShadow: { sm: 'none', DEFAULT: 'none', md: '0 1px 2px rgba(0,0,0,0.06)', lg: '0 8px 24px rgba(0,0,0,0.12)', xl: '0 12px 32px rgba(0,0,0,0.16)', '2xl': '0 16px 40px rgba(0,0,0,0.18)' },
      maxWidth: { page: '1280px' },
    },
  },
  plugins: [],
}
