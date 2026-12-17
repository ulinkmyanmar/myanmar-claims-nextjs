import { NextResponse } from "next/server";
import { getCurrentUserProfile, getSupabaseServerClient } from "@/lib/supabase-server";

const SCHEMA = "MyanmarClaimSystem";
const MEMBERS_TABLE = "mcs_members";
const CLAIMS_TABLE = "mcs_claims";

export async function GET() {
  try {
    const profile = await getCurrentUserProfile();

    if (!profile) {
      return NextResponse.json(
        { error: "Not authenticated." },
        { status: 401 }
      );
    }

    const supabase = await getSupabaseServerClient();

    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase is not configured." },
        { status: 500 }
      );
    }

    // Count real members using permanent Member IDs.
    const { count: totalMembers, error: membersError } = await supabase
      .schema(SCHEMA)
      .from(MEMBERS_TABLE)
      .select("id", { count: "exact", head: true });

    if (membersError) {
      throw new Error(membersError.message);
    }

    // Count real claims.
    const { count: totalClaims, error: claimsError } = await supabase
      .schema(SCHEMA)
      .from(CLAIMS_TABLE)
      .select("id", { count: "exact", head: true });

    if (claimsError) {
      throw new Error(claimsError.message);
    }

    // Initial production dataset.
    // We will connect this to real sync history later.
    return NextResponse.json({
      fileName: "Slim_Claims_Matching_Reference_2022_2026_June.xlsx",
      updatedAt: "-",
      totalMembers: totalMembers ?? 0,
      totalClaims: totalClaims ?? 0,
    });

  } catch (error) {
    console.error("Dashboard stats failed:", error);

    return NextResponse.json(
      { error: "Unable to load dashboard statistics." },
      { status: 500 }
    );
  }
}