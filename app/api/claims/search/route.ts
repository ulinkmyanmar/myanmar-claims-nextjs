import { NextResponse } from 'next/server'
import { getSupabaseServerClient } from '@/lib/supabase-server'

const SCHEMA = 'MyanmarClaimSystem'

const MEMBERS_TABLE = 'mcs_members'
const CLAIMS_TABLE = 'mcs_claims'

const MAX_MEMBERS = 200
const CLAIM_PAGE_SIZE = 500

type Member = {
  id: number
  client_name: string
  date_of_birth: string | null
  gender: string | null
}

function tokens(value: string): string[] {
  return value.trim().toLocaleLowerCase('en').split(/\s+/u).filter(Boolean)
}

function withoutSpaces(value: string): string {
  return tokens(value).join('')
}

function tokenSorted(value: string): string {
  return tokens(value).sort().join(' ')
}

function matchesName(storedName: string, searchedName: string): boolean {
  const name = storedName.trim().toLocaleLowerCase('en')
  const searched = searchedName.trim().toLocaleLowerCase('en')

  if (!searched) return true

  // Method 1: Normal full or partial name search.
  if (name.includes(searched)) return true

  // Method 2: Match names without spaces.
  if (withoutSpaces(name).includes(withoutSpaces(searched))) {
    return true
  }

  // Method 3: Partial token matching in any word order.
  const nameWords = tokens(name)
  const queryWords = tokens(searched)

  const remaining = [...nameWords]

  return queryWords.every((word) => {
    const index = remaining.indexOf(word)

    if (index === -1) return false

    remaining.splice(index, 1)
    return true
  })
}

export async function GET(request: Request) {
  try {
    const supabaseClient = await getSupabaseServerClient()

    if (!supabaseClient) {
      return NextResponse.json(
        { error: 'Supabase is not configured.' },
        { status: 500 }
      )
    }

    const supabase = supabaseClient
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 })

    const params = new URL(request.url).searchParams
    const name = (params.get('name') ?? '').trim()
    const dob = (params.get('dob') ?? '').trim()
    const gender = (params.get('gender') ?? '').trim()
    const keyword = (params.get('q') ?? '').trim() // Preserve existing ?q= links.

    if (!name && !dob && !gender && !keyword) {
      return NextResponse.json({ error: 'Enter at least one search field.' }, { status: 400 })
    }
    if ([name, dob, gender, keyword].some(value => value.length > 200)) {
      return NextResponse.json({ error: 'Search input is too long.' }, { status: 400 })
    }
    if (dob && !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      return NextResponse.json({ error: 'Date of birth must be YYYY-MM-DD.' }, { status: 400 })
    }
    if (gender && !['Male', 'Female'].includes(gender)) {
      return NextResponse.json({ error: 'Invalid gender.' }, { status: 400 })
    }

    // Search the real member registry directly in Supabase.
    // Matching names is only used to FIND members, never merge identities.
    const memberMap = new Map<number, Member>()

    const db = supabase

    async function searchMembers(searchName: string) {
      const found = new Map<number, Member>()

      const applyFilters = (query: any) => {
        if (dob) query = query.eq('date_of_birth', dob)
        if (gender) query = query.eq('gender', gender)
        return query
      }

      const addResults = (rows: Member[]) => {
        for (const member of rows) {
          if (!searchName || matchesName(member.client_name, searchName)) {
            found.set(Number(member.id), member)
          }
        }
      }

      const normalized = searchName.trim()
      const searchTokens = tokens(normalized)

      if (!normalized) {
        const { data, error } = await applyFilters(
          db.schema(SCHEMA)
            .from(MEMBERS_TABLE)
            .select('id,client_name,date_of_birth,gender')
            .order('id')
            .limit(MAX_MEMBERS + 1)
        )

        if (error) throw new Error(error.message)
        addResults((data ?? []) as Member[])
      } else {
        // Method 1: Normal names and partial words in any order.
        let normalQuery: any = db.schema(SCHEMA)
          .from(MEMBERS_TABLE)
          .select('id,client_name,date_of_birth,gender')

        for (const word of searchTokens) {
          normalQuery = normalQuery.ilike('normalized_name', `%${word}%`)
        }

        const { data: normalData, error: normalError } =
          await applyFilters(normalQuery).limit(MAX_MEMBERS + 1)

        if (normalError) throw new Error(normalError.message)
        addResults((normalData ?? []) as Member[])

        // Method 2: Search names without spaces.
        const compactName = withoutSpaces(normalized)

        const { data: compactData, error: compactError } =
          await applyFilters(
            db.schema(SCHEMA)
              .from(MEMBERS_TABLE)
              .select('id,client_name,date_of_birth,gender')
              .ilike('name_without_spaces', `%${compactName}%`)
          ).limit(MAX_MEMBERS + 1)

        if (compactError) throw new Error(compactError.message)
        addResults((compactData ?? []) as Member[])
      }

      if (found.size > MAX_MEMBERS) {
        throw new Error('Too many matching members. Narrow your search.')
      }

      return found
    }

    // Search names without scanning the full member database.
    const initialMembers = await searchMembers(name || keyword)

    for (const member of initialMembers.values()) {
      if (name && !matchesName(member.client_name, name)) continue
      if (keyword && !matchesName(member.client_name, keyword)) continue
      memberMap.set(Number(member.id), member)
    }


    if (keyword) {
      const safeKeyword = keyword.replace(/[%_,]/g, '')
      if (safeKeyword) {
        const { data: claimMatches, error: matchError } = await db.schema(SCHEMA)
          .from(CLAIMS_TABLE).select('member_id')
          .ilike('claim_no', `%${safeKeyword}%`).limit(MAX_MEMBERS + 1)
        if (matchError) throw new Error(matchError.message)
        if ((claimMatches?.length ?? 0) > MAX_MEMBERS) {
          return NextResponse.json({ error: 'Too many claim-number matches. Narrow your search.' }, { status: 400 })
        }
        const ids = [...new Set((claimMatches ?? []).map(c => Number(c.member_id)).filter(Boolean))]
          .filter(id => !memberMap.has(id))
        if (ids.length) {
          let query = db.schema(SCHEMA).from(MEMBERS_TABLE)
            .select('id,client_name,date_of_birth,gender').in('id', ids)
          if (dob) query = query.eq('date_of_birth', dob)
          if (gender) query = query.eq('gender', gender)
          const { data: extra, error: extraError } = await query
          if (extraError) throw new Error(extraError.message)
          for (const member of (extra ?? []) as Member[]) {
            if (name && !matchesName(member.client_name, name)) continue
            memberMap.set(Number(member.id), member)
          }
        }
      }
    }

    if (memberMap.size > MAX_MEMBERS) {
      return NextResponse.json({ error: 'Too many matching members. Narrow your search.' }, { status: 400 })
    }
    const ids = [...memberMap.keys()]
    if (ids.length === 0) return NextResponse.json({ claims: [] })

    const claims: Record<string, unknown>[] = []
    for (let offset = 0; ; offset += CLAIM_PAGE_SIZE) {
      const { data, error } = await db.schema(SCHEMA).from(CLAIMS_TABLE)
        .select('id,member_id,claim_no,client_name,claim_status,claim_type,incident_date,discharge_date,description')
        .in('member_id', ids).order('id').range(offset, offset + CLAIM_PAGE_SIZE - 1)
      if (error) throw new Error(error.message)
      const page = data ?? []
      claims.push(...page)
      if (page.length < CLAIM_PAGE_SIZE) break
      if (offset >= 99500) throw new Error('Too many claims to display. Narrow the search.')
    }

    return NextResponse.json({
      claims: claims.map(claim => {
        const member = memberMap.get(Number(claim.member_id))!
        return {
          ...claim,
          member_name: member.client_name,
          date_of_birth: member.date_of_birth,
          gender: member.gender,
        }
      }),
    })
  } catch (error) {
    console.error('Claim search failed', error)
    return NextResponse.json({ error: 'Unable to search claims. Please try again.' }, { status: 500 })
  }
}
