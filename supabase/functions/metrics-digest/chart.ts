/**
 * Builds a 14-day trend chart (Chart.js v4 config) for the Telegram metrics digest and renders it
 * as a PNG via QuickChart. Only aggregate integer arrays and DD.MM labels are sent (zero PII).
 */

export interface TrendPoint {
  day: string
  visits: number | null
  downloads: number | null
  active_day: number
  signups: number
}

const shortDate = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`

export function buildChartConfig(points: TrendPoint[]) {
  const labels = points.map((p) => shortDate(p.day))
  const hasVisits = points.some((p) => p.visits !== null)
  const hasDownloads = points.some((p) => p.downloads !== null)
  const first = labels[0] ?? ''
  const last = labels[labels.length - 1] ?? ''

  const datasets: Record<string, unknown>[] = []

  if (hasVisits) {
    datasets.push({
      type: 'line',
      label: 'Визиты',
      data: points.map((p) => p.visits ?? 0),
      yAxisID: 'y',
      borderColor: '#2563eb',
      backgroundColor: 'rgba(37, 99, 235, 0.08)',
      fill: true,
      tension: 0.3,
      borderWidth: 2.2,
      pointRadius: 2.5,
      order: 2,
    })
  }

  datasets.push({
    type: 'line',
    label: 'DAU',
    data: points.map((p) => p.active_day),
    yAxisID: 'y',
    borderColor: '#f97316',
    backgroundColor: 'transparent',
    tension: 0.3,
    borderWidth: 2.5,
    pointRadius: 3,
    order: 1,
  })

  if (hasDownloads) {
    datasets.push({
      type: 'bar',
      label: 'Скачать',
      data: points.map((p) => p.downloads ?? 0),
      yAxisID: 'y1',
      backgroundColor: 'rgba(13, 148, 136, 0.7)',
      borderRadius: 3,
      maxBarThickness: 16,
      order: 3,
    })
  }

  datasets.push({
    type: 'bar',
    label: 'Новые акк',
    data: points.map((p) => p.signups),
    yAxisID: 'y1',
    backgroundColor: 'rgba(124, 58, 237, 0.72)',
    borderRadius: 3,
    maxBarThickness: 16,
    order: 4,
  })

  return {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: false,
      plugins: {
        title: {
          display: true,
          text: `Fixnote · динамика (${first} – ${last})`,
          color: '#111827',
          font: { size: 15, weight: 'bold' },
          padding: { top: 8, bottom: 10 },
        },
        legend: {
          position: 'top',
          labels: { color: '#374151', boxWidth: 12, font: { size: 11 } },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#6b7280', font: { size: 10 } },
        },
        y: {
          position: 'left',
          beginAtZero: true,
          title: {
            display: true,
            text: hasVisits ? 'Визиты / DAU' : 'DAU',
            color: '#4b5563',
            font: { size: 10 },
          },
          grid: { color: 'rgba(0,0,0,0.06)' },
          ticks: { color: '#4b5563', precision: 0, font: { size: 10 } },
        },
        y1: {
          position: 'right',
          beginAtZero: true,
          title: {
            display: true,
            text: hasDownloads ? 'Скачать / Акк' : 'Новые акк',
            color: '#4b5563',
            font: { size: 10 },
          },
          grid: { drawOnChartArea: false },
          ticks: { color: '#4b5563', precision: 0, font: { size: 10 } },
        },
      },
    },
  }
}

export async function renderChartPng(points: TrendPoint[]): Promise<Uint8Array | null> {
  if (points.length < 2) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  try {
    const res = await fetch('https://quickchart.io/chart', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        version: '4',
        width: 720,
        height: 360,
        devicePixelRatio: 2,
        backgroundColor: '#ffffff',
        format: 'png',
        chart: buildChartConfig(points),
      }),
    })
    if (!res.ok) return null
    return new Uint8Array(await res.arrayBuffer())
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
