import { fixture } from "../data/fixture";

// Schematic of the two domestic legs. It does not represent a live position.
export function RouteMap() {
  return (
    <div className="map-art">
      <svg
        viewBox="0 0 530 352"
        role="img"
        aria-label="Esquema de la RN 3 de Río Gallegos a Bahía Blanca por Caleta Olivia"
      >
        <defs>
          <path
            id="coast"
            d="M-400-200H950V36L550 39 509 34 480 44 468 59 437 61 410 76 392 81 379 75 391 92 383 95 389 106 378 112 376 125 362 133 356 129 340 131 327 120 323 111 309 112 294 121 295 135 306 145 314 146 316 140 329 141 332 150 321 158 316 153 309 156 302 163 306 170 293 179 286 191 271 194 265 199 254 198 250 192 240 193 225 203 217 216 224 226 239 235 241 240 232 246 215 247 201 253 196 248 188 255 189 269 181 276 169 278 172 291 162 298 157 305 150 303 158 309 157 315 188 340 182 348 169 352 169 362 194 381 222 397 212 409 177 395 171 386 161 391 162 423 131 442 111 462 108 600H-400Z"
          />
          <clipPath id="land">
            <use href="#coast" />
          </clipPath>
          <path
            id="rn3"
            d="M126 293 128 281 124 267 135 257 143 243 158 238 169 224 177 223 191 206 197 191 209 181 229 180 240 169 256 165 264 148 275 140 274 126 290 108 303 105 315 96 325 97 338 105 349 103 354 96 353 85 369 68"
          />
        </defs>
        <rect x="-400" y="-200" width="1400" height="900" fill="#c4e2f4" />
        <use href="#coast" fill="#eef0e8" stroke="#add4e9" strokeWidth="2" />
        <g clipPath="url(#land)">
          <g fill="#dcebdc">
            <path d="M-250-200H72L52 16 89 48 72 65 43 61 24 80 39 127 21 147 6 141 10 188-9 198-24 219 7 246-8 288 22 326 33 355-3 399-240 470Z" />
            <path d="M129-34 167 10 159 32 204 43 221 34 247 42 259 31 284 37 287 5 340-56Z M91 152 111 128 140 133 151 157 140 165 133 186 120 180 96 179Z M272 123 285 113 294 130 309 139 290 155 283 144Z M86 247 104 238 121 244 107 260 85 271 54 260Z M355 29 372 18 405 20 421 44 412 53 370 45Z M-8 375 36 321 47 329 73 314 135 353 145 414Z" />
          </g>
          <g stroke="#cfd6ca" strokeWidth="1.2" strokeDasharray="5 4" fill="none">
            <path d="M-45 210 18 218 214 218 248 224 M5 98H225L327 129 M278-40 272 48 327 49 348 76 357 136 M101 31 100 97" />
          </g>
          <g stroke="#b2d8ec" strokeWidth="2.4" fill="none">
            <path d="M4 36Q25 38 51 51T85 60L99 53 119 56 127 49 148 55 173 49Q193 60 204 58L229 71 247 68 262 73 267 80 280 78 298 91 309 87 336 112 368 120 M-21 117Q34 108 49 128T88 143L121 147 139 160 152 161 157 168 176 166Q191 166 196 154L221 157 226 162 247 159 263 166 308 169 M-20 292L15 284 22 272 41 268 64 280 77 280 88 290 142 296 161 306" />
          </g>
          <g stroke="white" strokeWidth="2.2" fill="none" strokeLinejoin="round">
            <path d="M22-42 51 2 54 51 76 109 51 139 72 169 66 186 84 222 89 249 69 280 110 309 116 359 M121 297 74 315 22 314-10 336 M141 247 93 259 57 247 3 252-92 193 M191 206 143 212 123 199 83 222 35 228-43 218 M201 188 180 191 166 181 139 183 103 167 93 152 62 155 20 150-17 164 M255 165 203 170 152 146 123 142 76 109 22 107-8 67 M266 142 224 125 189 128 139 113 137 94 94 79 77 65 54 51-19 51 M292 108 273 99 247 84 220 91 168 82 134 68 120 42 87 40 34-19 M338 105 302 58 256 48 240 26 204 23 171-16 M366 67 335 63 302 58 295 11 272-13 M369 68 346 26 349-23 M369 68 401 25 453-17 M369 68 402 58 439 55 497 16 507-41 M380 114 371 68 367 12 402 25 465 23 549-9" />
            <path
              opacity=".75"
              strokeWidth="1.5"
              d="M18 389 54 327 69 280 57 247 35 228 64 171 51 139 22 107 10 29 M109 309 91 277 93 259 123 199 139 183 152 146 189 128 168 82 204 23 178-42 M170 226 165 181 189 128 211 109 220 91 256 48 249-26 M304 105 247 84 189 36 131 43 111-12 M403 57 401 25 367 12 295 11 254-25"
            />
          </g>
        </g>
        <g fontSize="11" fontWeight="600" fill="#788779" letterSpacing="2">
          <text x="123" y="36">
            RÍO NEGRO
          </text>
          <text x="87" y="128">
            CHUBUT
          </text>
          <text x="18" y="240">
            SANTA CRUZ
          </text>
          <text x="334" y="231" fill="#58839e" fontStyle="italic" letterSpacing="1.5">
            Mar Argentino
          </text>
        </g>
        <g fill="none" strokeLinejoin="round">
          <use href="#rn3" stroke="white" strokeWidth="10" />
          <use href="#rn3" stroke="#6B3FF9" strokeWidth="5.5" />
        </g>
        <g fill="white" stroke="#6B3FF9" strokeWidth="4">
          <circle cx="126" cy="293" r="7" />
          <circle cx="191" cy="206" r="5.5" />
        </g>
        <path
          d="M369 69c-2-3-14-15-14-24a14 14 0 1 1 28 0c0 9-12 21-14 24Z"
          fill="#6B3FF9"
          stroke="white"
          strokeWidth="2.5"
        />
        <circle cx="369" cy="45" r="5" fill="white" />
        <g
          fontSize="16"
          fontWeight="750"
          fill="#222437"
          paintOrder="stroke"
          stroke="#fff"
          strokeWidth="4"
          strokeLinejoin="round"
        >
          <text x="143" y="302">
            {fixture.route.legs[0].from.name}
          </text>
          <text x="179" y="205" textAnchor="end" fontSize="14">
            {fixture.route.legs[0].to.name}
          </text>
          <text x="350" y="59" textAnchor="end">
            {fixture.route.legs[1].to.name}
          </text>
        </g>
        <g transform="translate(229 111)">
          <rect width="39" height="22" rx="6" fill="white" stroke="#d7d6e1" />
          <text x="19.5" y="15" textAnchor="middle" fill="#564a70" fontSize="12" fontWeight="700">
            RN 3
          </text>
        </g>
      </svg>
      <span>Tramo nacional · mapa esquemático</span>
    </div>
  );
}
