import { defineConfig, type Plugin } from 'vite'

const ABOUT = 'Hot Hand is a two-player card duel played on a moving price chart, against a practice rival. Each round you hold three cards such as Buy, Sell, Short or Steal, or stay out, play one every ten seconds or watch it burn, and can sign with the devil for leverage. Bold comic-book art with a red devil, white gloves and flames. Fake money only, with recorded SOL prices.'

/** Puts the script and styles inside the HTML, so the page is a single file that needs no network. */
const oneFile = (): Plugin => ({
  name: 'one-file',
  enforce: 'post',
  transformIndexHtml: html => html.replace('</title>', `</title>\n    <meta name="claude:search" content="${ABOUT}">`),
  generateBundle: {
    // After Vite has finished filling in the script.
    order: 'post',
    handler(_, bundle) {
      const page = bundle['index.html']
      if (page?.type !== 'asset') throw new Error('The build made no index.html')
      let html = String(page.source)
      for (const [name, file] of Object.entries(bundle)) {
        const text = file.type === 'chunk' ? file.code : String(file.source), tag = new RegExp(`\\s*<(script|link)[^>]*${name.replace(/[.\\]/g, '\\$&')}[^>]*>(</script>)?`)
        if (file === page) continue
        if (!tag.test(html)) throw new Error(`${name} is not used by the page`)
        if (text.includes('__VITE_')) throw new Error(`${name} still has gaps for Vite to fill in`)
        html = html.replace(tag, '')
        html = file.type === 'chunk' ? html.replace('</body>', () => `<script type="module">${text.replaceAll('</script', '<\\/script')}</script>\n  </body>`) : html.replace('</head>', () => `<style>${text}</style>\n  </head>`)
        delete bundle[name]
      }
      page.source = html
    },
  },
})

// `pnpm page` builds one HTML file that plays recorded prices, for places that block the network.
export default defineConfig(({ mode }) => (mode !== 'page' ? {} : {
  base: './',
  plugins: [oneFile()],
  build: { outDir: 'dist-page', assetsInlineLimit: 10_000_000, rolldownOptions: { output: { codeSplitting: false } } },
}))
