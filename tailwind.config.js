/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        navy: "#002E6E",
        cyan: "#00BAF2",
        slate: "#F4F7FB",
        emerald: "#10B981",
        amber: "#F59E0B",
      },
      boxShadow: {
        card: "0 10px 32px rgba(0, 46, 110, 0.07)",
      },
    },
  },
  plugins: [],
};
