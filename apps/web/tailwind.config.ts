import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // Paleta AD — Brasa Espresso (MesaFlow · by WOW Systems)
        white: '#F8F4EE',
        zinc: {
          50: '#FAF7F2',
          100: '#F8F4EE',
          200: '#EAE2D7',
          300: '#D5C9BC',
          400: '#ADA39A',
          500: '#857B72',
          600: '#5E554E',
          700: '#423B35',
          800: '#2E2925',
          900: '#191614',
          950: '#0E0C0B',
        },
        orange: {
          50: '#FFF5EE',
          100: '#FDE8D8',
          200: '#F9CFAF',
          300: '#F7BD8A',
          400: '#F2A365',
          500: '#F27636',
          600: '#EA5E28',
          700: '#C94B1C',
          800: '#9C3A16',
          900: '#6E2912',
          950: '#35150A',
        },
        amber: {
          50: '#FDF7ED',
          100: '#FBEBD1',
          200: '#F6D5A3',
          300: '#F2BC74',
          400: '#F2A365',
          500: '#F28C38',
          600: '#E27A2B',
          700: '#B85F1E',
          800: '#8F4918',
          900: '#663413',
          950: '#331A0A',
        },
        emerald: {
          50: '#ECFDF5',
          100: '#D1FAE5',
          200: '#A7F3D0',
          300: '#6EE7B7',
          400: '#1FB87A',
          500: '#19A36B',
          600: '#148A5A',
          700: '#107049',
          800: '#0D5739',
          900: '#0A422C',
          950: '#062619',
        },
        brand: {
          50: '#FFF5EE',
          100: '#FDE8D8',
          400: '#F2A365',
          500: '#F27636',
          600: '#EA5E28',
          700: '#C94B1C',
          950: '#35150A',
        },
      },
    },
  },
  plugins: [],
};

export default config;
