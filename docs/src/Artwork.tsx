// Share the Blueprint paths from Studio between the logo and the exploded drawing.
export function Artwork() {
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute', color: 'var(--lv-accent)' }}>
      <defs>
        <g id="sf-smile" fill="currentColor">
          <path
            id="sfbrace"
            d="M522.5 283.5q5 0 5 5V346q0 5-5 5H500c-30 0-47.5 19.5-47.5 50v64
      c0 41-19.5 76-53.5 94q-2 1 0 2c34 18 53.5 50 53.5 90v59c0 31 17.5 50.5 47.5 50.5h22.5q5 0 5 5V824q0 5-5 5H476
      c-60 0-103.5-46-103.5-108v-69c0-34-18.5-56-50-58q-4.5-.3-4.5-5v-61q0-4.5 4.5-5c32-2 50-23 50-58v-74
      c0-62 43.5-107.5 103.5-107.5Z"
          />
          <use href="#sfbrace" transform="translate(1254 0) scale(-1 1)" />
          <rect id="sfeye" x="527.5" y="459.5" width="48.5" height="97" rx="24.25" />
          <use href="#sfeye" x="150.5" />
          <path
            d="M565.5 641.5C600 670.5 654 670.5 688.5 641.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="24"
            strokeLinecap="round"
          />
        </g>
        <g id="sf-lockup" fill="currentColor">
          <use href="#sf-smile" transform="translate(13.5 802.25) scale(.264)" style={{ color: 'var(--lv-accent)' }} />
          <path
            d="M359 926.5 335 929c-1-7-6-10.5-13-10.5-6.5 0-10.5 3-10.5 8 0 6 5 7.5 19 11.5
      19.5 5.5 29.5 12.5 29.5 31 0 19-15.5 32-38 32-24 0-39.5-13-40-34h25.5c1 8 6.5 12 15 12
      7.5 0 11.5-3.5 11.5-9 0-6-5-8.5-18-12-21.5-5.5-31.5-11.5-31.5-29.5 0-19 15-32 37.5-32 21 0 36 11 37 30Z"
          />
          <path
            id="sfe"
            fillRule="evenodd"
            d="M438.5 968.5h-51c1.5 9 6.5 13 15 13 6 0 10.5-2 12.5-7l22 2
      c-4 16-17.5 24.5-35 24.5-24 0-39.5-16-39.5-39.5 0-23 16-39.5 38.5-39.5 24 0 40.5 17 37.5 46.5Z
      M387.5 952.5h27c-1.5-7-6-11.5-13.5-11.5s-12 4.5-13.5 11.5Z"
          />
          <use href="#sfe" x="79" />
          <path
            d="M522.5 924h23l1 9c5-7 12-11 21.5-11 8 0 15.5 4 20.5 11.5 5.5-7.5 13.5-11.5 24-11.5
      15.5 0 25.5 11.5 25.5 29v48h-25.5v-43c0-7.5-3.5-12-9.5-12s-10 5-10 12v43h-25.5v-43
      c0-7.5-3.5-12-9.5-12s-10.5 5-10.5 12v43h-25Z"
          />
          <path
            d="M707 944.5 685 947c-1-5-4-7.5-9-7.5-4.5 0-7 2-7 5 0 4 4 5 13.5 7 18 4 26 10 26 24.5
      0 15-13 25-32.5 25-19.5 0-31.5-9-33-24l22-2c1.5 5 5 7.5 11.5 7.5 5.5 0 8.5-2 8.5-5.5 0-4-4-5-14-7
      -17-3.5-26.5-9-26.5-24 0-14 12.5-24 31.5-24 17.5 0 30 8.5 31 22.5Z"
          />
          <path d="M714.5 900H780v23.5h-39V942h32.5v22.5H741V999h-26.5Z" />
          <circle cx="799.25" cy="904.25" r="14.25" />
          <path
            d="M786.5 924H812v75h-25.5ZM820.5 924H844l.5 9.5c5-7.5 12-11.5 22-11.5 15 0 25.5 11 25.5 28v49h-25.5v-43
      c0-7.5-3.5-12-10-12s-11 5-11 12v43h-25Z"
          />
          <use href="#sfe" x="535" />
        </g>

        <pattern id="sf-dots" width="14" height="14" patternUnits="userSpaceOnUse">
          <circle r="1" cx="4" cy="4" fill="currentColor" opacity=".23" />
        </pattern>
        <pattern id="sf-hatch" patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(30)">
          <path d="M0 0v4" stroke="currentColor" strokeWidth="1.5" />
        </pattern>
        <path id="sf-face" d="M48 92Q39 87 48 82L176 14Q185 9 194 14L322 82Q331 87 322 92L194 160Q185 165 176 160Z" />
        <g id="sf-deck" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.4">
          <path d="M43.5 87v14q0 3 4.5 5l128 68q9 5 18 0l128-68q4.5-2 4.5-5V87" fill="var(--lv-surface)" />
          <path d="M185 162v14q4 0 9-2l128-68q4.5-2 4.5-5V87Z" fill="url(#sf-hatch)" stroke="none" />
          <use href="#sf-face" fill="var(--lv-surface)" />
          <g fill="currentColor" stroke="none">
            <ellipse cx="65" cy="87" rx="3" ry="1.6" />
            <ellipse cx="305" cy="87" rx="3" ry="1.6" />
            <ellipse cx="185" cy="24" rx="3" ry="1.6" />
            <ellipse cx="185" cy="150" rx="3" ry="1.6" />
          </g>
        </g>
        <g id="sf-layers">
          <rect x="1" y="1" width="368" height="363" fill="url(#sf-dots)" />
          <g fill="none" stroke="currentColor" strokeWidth="1.3">
            <path d="M4 14h20M14 4v20M346 14h20M356 4v20M4 351h20M14 341v20M346 351h20M356 341v20" />
          </g>
          <use href="#sf-deck" y="165" />
          <g fill="none" stroke="currentColor" strokeWidth="1.3" transform="matrix(.94 .5 -.94 .5 185 252)">
            <rect x="-58" y="-58" width="116" height="116" rx="6" />
            <rect x="-49" y="-49" width="98" height="98" rx="4" />
            <path d="M-38 0H38M0 -38V38" />
          </g>
          <use href="#sf-deck" y="90" />
          <g stroke="currentColor" fill="none" transform="matrix(.94 .5 -.94 .5 185 177)">
            <path d="M-61-51H61V51H-61ZM-61-32H61M-61-12H61M-61 8H61M-61 28H61M-25-51V51M24-51V51" strokeWidth="1.5" />
          </g>
          <g stroke="currentColor" strokeDasharray="3 4" fill="none">
            <path d="M65 100V252M305 100V252M185 166V315" />
          </g>
          <g transform="translate(0 15)">
            <use href="#sf-deck" />
            <use href="#sf-face" fill="currentColor" />
            <g style={{ color: 'var(--lv-on-accent)' }}>
              <use href="#sf-smile" transform="matrix(.15 .08 -.15 .08 174 -7)" />
            </g>
            <g fill="var(--lv-on-accent)">
              <ellipse cx="65" cy="87" rx="3" ry="1.6" />
              <ellipse cx="305" cy="87" rx="3" ry="1.6" />
              <ellipse cx="185" cy="24" rx="3" ry="1.6" />
              <ellipse cx="185" cy="150" rx="3" ry="1.6" />
            </g>
          </g>
        </g>
      </defs>
    </svg>
  )
}

// Keep the wordmark in the original proportions at every header width.
export function Logo() {
  return (
    <svg viewBox="84 864 904 170" aria-hidden="true">
      <use href="#sf-lockup" />
    </svg>
  )
}

// Keep the Blueprint layers crisp as the landing page scales.
export function Stack() {
  return (
    <svg
      className="sf-stack"
      viewBox="0 0 370 365"
      role="img"
      aria-label="Exploded drawing of the SeemsFine framework, a table and storage"
    >
      <use href="#sf-layers" />
    </svg>
  )
}
