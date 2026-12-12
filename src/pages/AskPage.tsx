import { useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Link,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import SendOutlinedIcon from '@mui/icons-material/SendOutlined'
import { askPortfolio, type AskCitation } from '../lib/ai-api'

function CitationCard({ c }: { c: AskCitation }) {
  const label = c.source_type ?? 'source'
  return (
    <Box
      sx={{
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        p: 1.25,
      }}
    >
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
        <Chip size="small" label={label} />
        {c.symbol_tags?.map((s) => (
          <Chip key={s} size="small" variant="outlined" label={s} />
        ))}
      </Stack>
      <Typography variant="body2" fontWeight={600}>
        {c.title || 'Untitled'}
      </Typography>
      {c.url && (
        <Link href={c.url} target="_blank" rel="noreferrer" variant="caption">
          {c.url}
        </Link>
      )}
      {c.excerpt && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
          {c.excerpt}
        </Typography>
      )}
    </Box>
  )
}

export function AskPage() {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<string | null>(null)
  const [citations, setCitations] = useState<AskCitation[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const q = question.trim()
    if (!q) return
    setLoading(true)
    setError(null)
    try {
      const res = await askPortfolio(q)
      setAnswer(res.answer)
      setCitations(res.citations ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ask failed')
      setAnswer(null)
      setCitations([])
    } finally {
      setLoading(false)
    }
  }

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h5">Ask my portfolio</Typography>
        <Typography variant="body2" color="text.secondary">
          RAG over your holdings snapshot, YouTube research, and PSX DPS filings. Research only —
          not financial advice.
        </Typography>
      </Box>

      <Card>
        <CardContent>
          <Stack spacing={2}>
            <TextField
              label="Question"
              placeholder="e.g. Am I underweight Top N? What do filings say about HUBC?"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              multiline
              minRows={2}
              fullWidth
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit()
              }}
            />
            <Box>
              <Button
                variant="contained"
                startIcon={<SendOutlinedIcon />}
                onClick={() => void submit()}
                disabled={loading || !question.trim()}
              >
                {loading ? 'Thinking…' : 'Ask'}
              </Button>
            </Box>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </CardContent>
      </Card>

      {answer && (
        <Card>
          <CardContent>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              Answer
            </Typography>
            <Typography
              variant="body2"
              component="div"
              sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}
            >
              {answer}
            </Typography>
          </CardContent>
        </Card>
      )}

      {citations.length > 0 && (
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            Citations
          </Typography>
          <Stack spacing={1}>
            {citations.map((c) => (
              <CitationCard key={c.id} c={c} />
            ))}
          </Stack>
        </Box>
      )}
    </Stack>
  )
}
