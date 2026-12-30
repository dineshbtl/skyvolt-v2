import { NextRequest, NextResponse } from 'next/server'

async function handleProxy(request: NextRequest, props: { params: Promise<{ path?: string[] }> }) {
  const params = await props.params
  const pathStr = (params.path || []).join('/')
  const targetUrl = `http://127.0.0.1:3080/mini/${pathStr}${request.nextUrl.search}`

  try {
    const headers = new Headers()
    request.headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'host') {
        headers.set(key, value)
      }
    })

    const fetchOptions: RequestInit = {
      method: request.method,
      headers,
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      fetchOptions.body = await request.arrayBuffer()
    }

    const res = await fetch(targetUrl, fetchOptions)
    const body = await res.arrayBuffer()

    const responseHeaders = new Headers()
    res.headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'content-encoding') {
        responseHeaders.set(key, value)
      }
    })
    responseHeaders.set('Access-Control-Allow-Origin', '*')

    return new NextResponse(body, {
      status: res.status,
      headers: responseHeaders,
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Mini Proxy Error' }, { status: 502 })
  }
}

export async function GET(request: NextRequest, props: { params: Promise<{ path?: string[] }> }) {
  if (request.nextUrl.pathname === '/mini') {
    return NextResponse.redirect(new URL('/mini/', request.url), 308)
  }
  return handleProxy(request, props)
}

export async function POST(request: NextRequest, props: { params: Promise<{ path?: string[] }> }) {
  return handleProxy(request, props)
}

export async function PUT(request: NextRequest, props: { params: Promise<{ path?: string[] }> }) {
  return handleProxy(request, props)
}

export async function DELETE(request: NextRequest, props: { params: Promise<{ path?: string[] }> }) {
  return handleProxy(request, props)
}
