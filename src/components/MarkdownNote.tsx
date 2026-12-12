import { Typography } from '@mui/material'

/**
 * Minimal renderer for the markdown we generate ourselves: `##` headings,
 * `-` bullets, and paragraphs. Not a general markdown parser.
 */
export function MarkdownNote({ markdown }: { markdown: string }) {
  const blocks = markdown.split('\n').filter((line) => line.trim())
  return (
    <>
      {blocks.map((line, index) => {
        if (line.startsWith('### ')) {
          return (
            <Typography key={index} variant="subtitle2" fontWeight={700} mt={1}>
              {line.slice(4)}
            </Typography>
          )
        }
        if (line.startsWith('## ')) {
          return (
            <Typography key={index} variant="subtitle1" fontWeight={700} mt={1.5}>
              {line.slice(3)}
            </Typography>
          )
        }
        if (line.startsWith('- ')) {
          return (
            <Typography key={index} variant="body2" sx={{ pl: 2 }}>
              • {line.slice(2)}
            </Typography>
          )
        }
        return (
          <Typography key={index} variant="body2" paragraph sx={{ mb: 1 }}>
            {line}
          </Typography>
        )
      })}
    </>
  )
}
