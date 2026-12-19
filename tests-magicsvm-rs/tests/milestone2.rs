//! Milestone 2: table lifecycle, escrow, delegation, private hands, VRF deal, oracle start prices.
mod common;
use common::*;

// ---------------------------------------------------------------- tests

#[test]
fn seating_and_escrow() {
    let mut env = Env::new(1);
    let host = env.host.insecure_clone();
    let host_before = env.svm.get_balance(&host.pubkey()).unwrap();
    env.seat_all();

    let t = env.read_table(BASE);
    assert_eq!(t.phase, Phase::Waiting);
    assert_eq!(t.seat_count as usize, MAX_SEATS);
    assert_eq!(t.unit, BUY_IN / BUY_IN_UNITS);
    for s in 0..MAX_SEATS {
        let p = env.players[s].insecure_clone();
        let p = &p;
        assert_eq!(t.seats[s], kp_pk(p));
        let h = env.read_hand(BASE, s, None).unwrap();
        assert_eq!((h.player, h.seat, h.dealt), (kp_pk(p), s as u8, false));
    }
    let vault = env.svm.get_account_for(BASE, &addr(&env.vault())).unwrap();
    assert_eq!(vault.lamports, BUY_IN * MAX_SEATS as u64);
    assert_eq!(vault.owner, addr(&system_program::ID));
    assert!(host_before - env.svm.get_balance(&host.pubkey()).unwrap() > BUY_IN);

    // full table, double seat
    let late = Keypair::new();
    env.svm.airdrop(&late.pubkey(), LAMPORTS_PER_SOL).unwrap();
    let j = env.join_ix(&late);
    assert_err_contains(env.send(BASE, &late, &[j]), "TableFull");
    let mut env2 = Env::new(2);
    let c = env2.create_ix();
    let h2 = env2.host.insecure_clone();
    env2.ok(BASE, &h2, &[c], "create");
    let j = env2.join_ix(&h2);
    assert!(env2.send(BASE, &h2, &[j]).is_err(), "host cannot take a second seat");

    // cannot start before every hand is delegated
    let st = env.start_ix(&host);
    assert_err_contains(env.send(BASE, &host, &[st]), "HandNotDelegated");
}

#[test]
fn cancel_refunds_every_seat() {
    let mut env = Env::new(3);
    let c = env.create_ix();
    let host = env.host.insecure_clone();
    env.ok(BASE, &host, &[c], "create");
    let p1 = env.players[1].insecure_clone();
    let j = env.join_ix(&p1);
    env.ok(BASE, &p1, &[j], "join");
    let p1_before = env.svm.get_balance(&p1.pubkey()).unwrap();

    let refund_metas = |env: &Env| -> Vec<AccountMeta> {
        (0..2)
            .flat_map(|s| {
                [
                    AccountMeta::new(addr(&kp_pk(&env.players[s])), false),
                    AccountMeta::new(addr(&env.hand(s)), false),
                ]
            })
            .collect()
    };
    let cancel = |env: &Env, caller: &Keypair| {
        ix(
            instruction::CancelTable {},
            accounts::CancelTable {
                caller: kp_pk(caller),
                table: env.table(),
                vault: env.vault(),
                system_program: system_program::ID,
            },
            refund_metas(env),
        )
    };
    // a seated non-host cannot cancel before the timeout
    let ci = cancel(&env, &p1);
    assert_err_contains(env.send(BASE, &p1, &[ci]), "CancelTooEarly");

    let ci = cancel(&env, &host);
    env.ok(BASE, &host, &[ci], "cancel_table");
    assert_eq!(env.read_table(BASE).phase, Phase::Cancelled);
    assert!(env.svm.get_account_for(BASE, &addr(&env.vault())).map_or(0, |a| a.lamports) == 0);
    assert!(env.svm.get_account_for(BASE, &addr(&env.hand(1))).map_or(true, |a| a.lamports == 0));
    // buy-in plus hand rent (incl. the permission pre-fund) came back
    assert!(env.svm.get_balance(&p1.pubkey()).unwrap() > p1_before + BUY_IN);
    // a cancelled table takes no more players
    let late = Keypair::new();
    env.svm.airdrop(&late.pubkey(), LAMPORTS_PER_SOL).unwrap();
    let j = env.join_ix(&late);
    assert_err_contains(env.send(BASE, &late, &[j]), "WrongPhase");
}

#[test]
fn private_vrf_deal_and_start_prices() {
    let mut env = Env::new(4);
    env.to_dealt();
    let host = env.host.insecure_clone();

    // delegated
    for s in 0..MAX_SEATS {
        assert_eq!(env.svm.get_account_for(BASE, &addr(&env.hand(s))).unwrap().owner, addr(&DELEGATION_PROGRAM_ID));
    }
    assert_eq!(env.svm.get_account_for(BASE, &addr(&env.table())).unwrap().owner, addr(&DELEGATION_PROGRAM_ID));

    let t = env.read_table(ER);
    assert_eq!(t.phase, Phase::Dealing);
    assert!(t.dealt && !t.vrf_pending);
    assert_eq!(t.dealt_mask.count_ones(), 12);

    // privacy: each player reads only their own hand; strangers and anonymous read nothing
    let stranger = Keypair::new();
    let mut union = 0u32;
    for s in 0..MAX_SEATS {
        let owner = env.players[s].insecure_clone();
        let h = env.read_hand(ER, s, Some(&owner)).expect("owner reads own hand");
        assert!(h.dealt && !h.revealed);
        let mut toks = h.tokens.to_vec();
        toks.sort();
        toks.dedup();
        assert_eq!(toks.len(), 3, "3 distinct tokens");
        for tk in h.tokens {
            assert!((tk as usize) < TOKENS.len());
            assert_eq!(union & (1 << tk), 0, "token dealt twice");
            union |= 1 << tk;
        }
        assert!(env.read_hand(ER, s, None).is_none(), "anonymous must not read seat {s}");
        assert!(env.read_hand(ER, s, Some(&stranger)).is_none(), "stranger must not read seat {s}");
        let other = env.players[(s + 1) % MAX_SEATS].insecure_clone();
        assert!(env.read_hand(ER, s, Some(&other)).is_none(), "opponent must not read seat {s}");
    }
    assert_eq!(union, t.dealt_mask);

    // a second deal is refused
    let deal = env.deal_ix(&host, 9);
    assert_err_contains(env.send(ER, &host, &[deal]), "AlreadyDealt");

    // open_betting: wrong feed list, stale feeds, then success
    let price = |i: usize| 1_000_000 + 1_000 * i as i64;
    env.set_feeds(price, NOW);
    let mut feeds = dealt_feeds(t.dealt_mask);
    let ob = env.open_betting_ix(&host, &feeds[1..]);
    assert_err_contains(env.send(ER, &host, &[ob]), "BadFeedList");
    feeds.swap(0, 1);
    let ob = env.open_betting_ix(&host, &feeds);
    assert_err_contains(env.send(ER, &host, &[ob]), "BadFeed");
    feeds.swap(0, 1);

    env.set_feeds(price, NOW - 31);
    let ob = env.open_betting_ix(&host, &feeds);
    assert_err_contains(env.send(ER, &host, &[ob]), "StalePrice");

    env.set_feeds(price, NOW - 2);
    let ob = env.open_betting_ix(&host, &feeds);
    env.ok(ER, &host, &[ob], "open_betting");

    let t = env.read_table(ER);
    assert_eq!(t.phase, Phase::Betting);
    assert_eq!(t.betting_round, 1);
    assert_eq!(t.pot, 4 * t.unit);
    assert_eq!(t.to_act, 1);
    for i in 0..TOKENS.len() {
        if t.dealt_mask & (1 << i) != 0 {
            assert_eq!(t.start_prices[i], price(i));
            assert_eq!(t.start_expos[i], TOKENS[i].exponent);
        } else {
            assert_eq!(t.start_prices[i], 0, "undealt token {i} must not be priced");
        }
    }
    let ob = env.open_betting_ix(&host, &feeds);
    assert_err_contains(env.send(ER, &host, &[ob]), "WrongPhase");
}

#[test]
fn deal_requires_full_delegated_table() {
    let mut env = Env::new(5);
    env.seat_all();
    let host = env.host.insecure_clone();
    for s in 0..3 {
        let d = env.delegate_hand_ix(s, &host);
        env.ok(BASE, &host, &[d], "delegate_hand");
    }
    let st = env.start_ix(&host);
    assert_err_contains(env.send(BASE, &host, &[st]), "HandNotDelegated");
    let d = env.delegate_hand_ix(3, &host);
    env.ok(BASE, &host, &[d], "delegate_hand 3");
    // delegating a hand twice fails (already owned by the delegation program)
    let d = env.delegate_hand_ix(3, &host);
    assert!(env.send(BASE, &host, &[d]).is_err());
    let st = env.start_ix(&host);
    env.ok(BASE, &host, &[st], "start_game");
    // the deal must not run before permissions exist: deal creates them atomically
    let deal = env.deal_ix(&host, 1);
    env.ok(ER, &host, &[deal], "deal");
    for s in 0..MAX_SEATS {
        let perm = EphemeralPermission::find_pda(&env.hand(s)).0;
        let a = env.svm.get_account_for(ER, &addr(&perm)).expect("permission created");
        assert_eq!(a.owner, addr(&PERMISSION_PROGRAM_ID));
    }
    // a pending request blocks a re-request until the retry window
    let deal = env.deal_ix(&host, 2);
    assert_err_contains(env.send(ER, &host, &[deal]), "VrfPending");
    env.fulfill_vrf();
    assert!(env.read_table(ER).dealt);
}
