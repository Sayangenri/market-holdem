//! Milestone 7: SOAR leaderboard. Runs against `fixtures/soar.so`, the SOAR program dumped from
//! devnet (`SoarNNzw…`, last deployed in slot 268779916), so instruction layouts are checked
//! against the deployed binary rather than the (older) published IDL.
mod common;
use common::*;
use market_holdem::betting::Action::*;
use market_holdem::leaderboard::{
    soar_player_pda, soar_player_scores_pda, ScoreReceipt, SCORE_RECEIPT_SEED, SOAR_AUTH_SEED, SOAR_GAME,
    SOAR_LEADERBOARD, SOAR_PROGRAM_ID, SOAR_TOP_ENTRIES,
};

const UNIT: u64 = BUY_IN / 24;

// Anchor discriminators: sha256("account:<Name>" | "global:<ix>")[..8].
const GAME_DISC: [u8; 8] = [27, 90, 166, 125, 74, 100, 121, 18];
const TOP_ENTRIES_DISC: [u8; 8] = [89, 224, 101, 46, 205, 108, 107, 0];
const ADD_LEADERBOARD: [u8; 8] = [144, 52, 184, 146, 225, 137, 102, 49];
const INITIALIZE_PLAYER: [u8; 8] = [79, 249, 88, 177, 220, 62, 56, 128];
const REGISTER_PLAYER: [u8; 8] = [242, 146, 194, 234, 234, 145, 228, 42];

fn start_price(i: usize) -> i64 {
    1_000_000_000 + 7_910 * i as i64
}

fn borsh_str(out: &mut Vec<u8>, s: &str) {
    out.extend_from_slice(&(s.len() as u32).to_le_bytes());
    out.extend_from_slice(s.as_bytes());
}

fn soar_ix(data: Vec<u8>, metas: Vec<AccountMeta>) -> Instruction {
    Instruction { program_id: addr(&SOAR_PROGRAM_ID), accounts: metas, data }
}
fn w(p: Pubkey, signer: bool) -> AccountMeta {
    AccountMeta::new(addr(&p), signer)
}
fn r(p: Pubkey, signer: bool) -> AccountMeta {
    AccountMeta::new_readonly(addr(&p), signer)
}

/// Writes the SOAR `Game` account at its pinned address (its keypair only signs on devnet), with
/// `auth = [admin, soar-auth PDA]`, then adds leaderboard #1 through SOAR itself.
fn setup_soar(env: &mut Env, admin: &Keypair) {
    let fixtures = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures");
    env.svm.add_program_from_file(addr(&SOAR_PROGRAM_ID), fixtures.join("soar.so")).unwrap();
    let soar_auth = Pubkey::find_program_address(&[SOAR_AUTH_SEED], &market_holdem::ID).0;
    let mut game = GAME_DISC.to_vec();
    borsh_str(&mut game, "Market Hold'em");
    borsh_str(&mut game, "Poker where the cards are tokens");
    game.extend_from_slice(&[5, 2]); // genre Casual, type Web
    game.extend_from_slice(&[0; 32]); // nft_meta
    game.extend_from_slice(&0u64.to_le_bytes()); // leaderboard_count
    game.extend_from_slice(&0u64.to_le_bytes()); // achievement_count
    game.extend_from_slice(&2u32.to_le_bytes());
    game.extend_from_slice(kp_pk(admin).as_ref());
    game.extend_from_slice(soar_auth.as_ref());
    game.resize(512, 0);
    let lamports = env.svm.minimum_balance_for_rent_exemption(game.len());
    env.svm
        .set_account(
            addr(&SOAR_GAME),
            StockAccount { lamports, data: game, owner: addr(&SOAR_PROGRAM_ID), executable: false, rent_epoch: 0 },
        )
        .unwrap();

    let mut data = ADD_LEADERBOARD.to_vec();
    borsh_str(&mut data, "Biggest wins");
    data.extend_from_slice(&[0; 32]); // nft_meta
    data.extend_from_slice(&[1, 9]); // decimals: Some(9)
    data.push(0); // min_score: None
    data.push(0); // max_score: None
    data.push(10); // scores_to_retain
    data.push(0); // is_ascending: false
    data.push(0); // allow_multiple_scores: false
    let admin_pk = kp_pk(admin);
    let ix = soar_ix(
        data,
        vec![
            r(admin_pk, true),
            w(admin_pk, true),
            w(SOAR_GAME, false),
            w(SOAR_LEADERBOARD, false),
            w(SOAR_TOP_ENTRIES, false),
            r(system_program::ID, false),
        ],
    );
    env.ok(BASE, admin, &[ix], "soar add_leaderboard");
}

/// `initialize_player` + `register_player` for `user` (the user signs and pays).
fn register(env: &mut Env, user: &Keypair, name: &str) {
    let u = kp_pk(user);
    let player = soar_player_pda(&u);
    let mut init = INITIALIZE_PLAYER.to_vec();
    borsh_str(&mut init, name);
    init.extend_from_slice(&[0; 32]);
    let init = soar_ix(init, vec![w(u, true), r(u, true), w(player, false), r(system_program::ID, false)]);
    let reg = soar_ix(
        REGISTER_PLAYER.to_vec(),
        vec![
            w(u, true),
            r(u, true),
            r(player, false),
            r(SOAR_GAME, false),
            r(SOAR_LEADERBOARD, false),
            w(soar_player_scores_pda(&player), false),
            r(system_program::ID, false),
        ],
    );
    env.ok(BASE, user, &[init, reg], "soar register player");
}

fn receipt(env: &Env, seat: u8) -> Pubkey {
    Pubkey::find_program_address(&[SCORE_RECEIPT_SEED, env.table().as_ref(), &[seat]], &market_holdem::ID).0
}

fn submit_ix(env: &Env, payer: &Keypair, seat: u8) -> Instruction {
    let user = kp_pk(&env.players[seat as usize]);
    let player = soar_player_pda(&user);
    ix(
        instruction::SubmitLeaderboard { seat },
        accounts::SubmitLeaderboard {
            payer: kp_pk(payer),
            table: env.table(),
            receipt: receipt(env, seat),
            soar_auth: Pubkey::find_program_address(&[SOAR_AUTH_SEED], &market_holdem::ID).0,
            soar_player: player,
            soar_game: SOAR_GAME,
            soar_leaderboard: SOAR_LEADERBOARD,
            soar_player_scores: soar_player_scores_pda(&player),
            soar_top_entries: SOAR_TOP_ENTRIES,
            soar_program: SOAR_PROGRAM_ID,
            system_program: system_program::ID,
        },
        vec![],
    )
}

/// (player profile, score) for each top entry, best first.
fn top_entries(env: &Env) -> Vec<(Pubkey, u64)> {
    let a = env.svm.get_account_for(BASE, &addr(&SOAR_TOP_ENTRIES)).expect("top entries");
    let d = &a.data;
    assert_eq!(d[..8], TOP_ENTRIES_DISC);
    assert_eq!(d[8], 0, "descending");
    let n = u32::from_le_bytes(d[9..13].try_into().unwrap()) as usize;
    (0..n)
        .map(|i| {
            let o = 13 + i * 48;
            (Pubkey::try_from(&d[o..o + 32]).unwrap(), u64::from_le_bytes(d[o + 32..o + 40].try_into().unwrap()))
        })
        .collect()
}

#[test]
fn settled_win_goes_to_the_soar_leaderboard_once() {
    let mut env = Env::new(31);
    let admin = Keypair::new();
    env.svm.airdrop(&admin.pubkey(), LAMPORTS_PER_SOL).unwrap();
    setup_soar(&mut env, &admin);
    assert_eq!(top_entries(&env), vec![(Pubkey::default(), 0); 10]);
    let winner = env.players[1].insecure_clone();
    register(&mut env, &winner, "seat-one");

    env.to_betting(start_price);
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), LAMPORTS_PER_SOL).unwrap();
    let s = submit_ix(&env, &stranger, 1);
    assert!(env.send(BASE, &stranger, &[s]).is_err(), "table still delegated mid-hand");

    env.play(&[Bet, Fold, Fold, Fold]); // seat 1 bets, everyone else folds
    let top = env.top_up_escrow_ix(&stranger, 10_000_000);
    env.ok(BASE, &stranger, &[top], "top up escrow");
    let s = env.settle_ix(&stranger, &[]);
    env.ok(ER, &stranger, &[s], "settle");
    let t = env.read_table(BASE);
    assert_eq!((t.phase, t.winners), (Phase::Settled, 0b0010));
    // Pot = 4 antes + the 1-unit bet; seat 1 put in ante + bet = 2 units.
    let profit = t.pot - t.total_contrib[1];
    assert_eq!(profit, 3 * UNIT);

    let s = submit_ix(&env, &stranger, 0);
    assert_err_contains(env.send(BASE, &stranger, &[s]), "NoWinToRecord");
    let s = submit_ix(&env, &stranger, 1);
    env.ok(BASE, &stranger, &[s], "submit_leaderboard");

    let entries = top_entries(&env);
    assert_eq!(entries[0], (soar_player_pda(&kp_pk(&winner)), profit));
    assert_eq!(entries[1], (Pubkey::default(), 0));
    let rc = env.svm.get_account_for(BASE, &addr(&receipt(&env, 1))).expect("receipt");
    assert_eq!(ScoreReceipt::try_deserialize(&mut &rc.data[..]).unwrap().score, profit);

    let s = submit_ix(&env, &stranger, 1);
    assert!(env.send(BASE, &stranger, &[s]).is_err(), "a win is recorded once");
    assert_eq!(top_entries(&env)[0].1, profit);
}

#[test]
fn unregistered_winner_and_wrong_accounts_are_rejected() {
    let mut env = Env::new(32);
    let admin = Keypair::new();
    env.svm.airdrop(&admin.pubkey(), LAMPORTS_PER_SOL).unwrap();
    setup_soar(&mut env, &admin);
    env.to_betting(start_price);
    env.play(&[Bet, Fold, Fold, Fold]);
    let payer = env.players[2].insecure_clone();
    let top = env.top_up_escrow_ix(&payer, 10_000_000);
    env.ok(BASE, &payer, &[top], "top up escrow");
    let s = env.settle_ix(&payer, &[]);
    env.ok(ER, &payer, &[s], "settle");

    // Seat 1 won but never registered with SOAR: SOAR rejects the missing profile.
    let s = submit_ix(&env, &payer, 1);
    assert!(env.send(BASE, &payer, &[s]).is_err());
    // Someone else's SOAR profile cannot stand in for the winner's.
    let other = env.players[3].insecure_clone();
    register(&mut env, &other, "seat-three");
    let mut s = submit_ix(&env, &payer, 1);
    let theirs = soar_player_pda(&kp_pk(&other));
    s.accounts[4].pubkey = addr(&theirs);
    s.accounts[7].pubkey = addr(&soar_player_scores_pda(&theirs));
    assert_err_contains(env.send(BASE, &payer, &[s]), "BadAccount");

    // Once registered, the win can still be recorded.
    let winner = env.players[1].insecure_clone();
    register(&mut env, &winner, "seat-one");
    let s = submit_ix(&env, &payer, 1);
    env.ok(BASE, &payer, &[s], "submit after registering");
    assert_eq!(top_entries(&env)[0].0, soar_player_pda(&kp_pk(&winner)));
}
