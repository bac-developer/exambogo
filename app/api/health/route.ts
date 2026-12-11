import { NextResponse } from 'next/server';
import firebaseConfig from '../../../firebase-applet-config.json';

export async function GET() {
  return NextResponse.json({
    ok: true,
    app: 'Exambogo',
    projectId: firebaseConfig.projectId,
  });
}
