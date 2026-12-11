import { NextResponse } from 'next/server';
import firebaseConfig from '../../../firebase-applet-config.json';

export async function GET() {
  return NextResponse.json({
    ok: true,
    app: 'Exambogo',
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || firebaseConfig.projectId,
  });
}
