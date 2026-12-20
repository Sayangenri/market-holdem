//! USDC tables played with CHIP, demo tables, config, pause and void.
//!
//! USDC is a fake mint account at Circle's devnet USDC address (test mint authority); CHIP is a
//! fake mint whose authority is the program's `chip-mint` PDA, as on devnet. CHIP goes through
//! the Ephemeral SPL Token program (`fixtures/espl.so`, dumped from devnet); USDC never leaves
//! the base layer. MagicSVM projects a delegated eATA onto its owner's canonical ATA on the ER,
//! as the devnet validator does.
mod common;
use anchor_spl::associated_token::get_associated_token_address;
use common::*;
use market_holdem::betting::Action::*;
use market_holdem::escrow::{chip_mint_authority, stack_pda, token_payout_pda, TokenPayout, DEMO_CREDITS, POT, TREASURY};
use market_holdem::state::{DEMO_BUY_IN, VOID_AFTER_SECS};

const ESPL: Pubkey = Pubkey::from_str_const("SPLxh1LVZzEkX99H6rqYizhytLWPZVV296zyYDPagv2");
const CHIP: Pubkey = CHIP_TEST_MINT;
/// 0.5 USDC: units of 20_833 base units, 8 base units left over per seat (always refunded).
const BUY: u64 = 500_000;
const U: u64 = BUY / 24;
const DUST: u64 = BUY - 24 * U;
/// One CHIP (6 decimals) per betting unit.
const C: u64 = 1_000_000;
/// What every test wallet starts with: 1,000 USDC.
const START: u64 = 1_000_000_000;

fn espl_pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &ESPL).0
}
fn eata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    espl_pda(&[owner.as_ref(), mint.as_ref()])
}
fn usdc_ata(owner: &Pubkey) -> Pubkey {
    get_associated_token_address(owner, &USDC_DEVNET)
}
fn chip_ata(owner: &Pubkey) -> Pubkey {
    get_associated_token_address(owner, &CHIP)
}
fn meta(p: Pubkey, w: bool) -> AccountMeta {
    if w {
        AccountMeta::new(addr(&p), false)
    } else {
        AccountMeta::new_readonly(addr(&p), false)
    }
}

fn mint_account(authority: &Pubkey, decimals: u8) -> StockAccount {
    // SPL Mint: COption<authority>, supply, decimals, initialized, COption<freeze>
    let mut m = vec![0u8; 82];
    m[0] = 1;
    m[4..36].copy_from_slice(authority.as_ref());
    m[44] = decimals;
    m[45] = 1;
    StockAccount { lamports: 10_000_000, data: m, owner: addr(&anchor_spl::token::ID), executable: false, rent_epoch: 0 }
}

struct Usdc {
    env: Env,
    mint_authority: Keypair,
    treasury: Keypair,
}

/// eSPL with a CHIP global vault, USDC and CHIP mints, 1,000 USDC in every player's ATA.
fn usdc_env(table_id: u64) -> Usdc {
    let mut env = Env::new(table_id);
    let fixtures = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures");
    env.svm.add_program_from_file(addr(&ESPL), fixtures.join("espl.so")).unwrap();
    let mint_authority = Keypair::new();
    env.svm.airdrop(&mint_authority.pubkey(), 5 * LAMPORTS_PER_SOL).unwrap();
    env.svm.set_account(addr(&USDC_DEVNET), mint_account(&kp_pk(&mint_authority), 6)).unwrap();
    env.svm.set_account(addr(&CHIP), mint_account(&chip_mint_authority().0, 6)).unwrap();
    env.svm.airdrop(&addr(&espl_pda(&[b"rent"])), 10 * LAMPORTS_PER_SOL).unwrap();
    let host = env.host.insecure_clone();
    let gv = espl_pda(&[CHIP.as_ref()]);
    let init_vault = Instruction {
        program_id: addr(&ESPL),
        accounts: vec![
            meta(gv, true),
            AccountMeta::new(host.pubkey(), true),
            meta(CHIP, false),
            meta(eata(&gv, &CHIP), true),
            meta(chip_ata(&gv), true),
            meta(anchor_spl::token::ID, false),
            meta(anchor_spl::associated_token::ID, false),
            meta(system_program::ID, false),
        ],
        data: vec![1],
    };
    env.ok(BASE, &host, &[init_vault], "eSPL initialize the CHIP global vault");
    let treasury = Keypair::new();
    env.svm.airdrop(&treasury.pubkey(), LAMPORTS_PER_SOL).unwrap();
    let mut u = Usdc { env, mint_authority, treasury };
    for s in 0..MAX_SEATS {
        let p = kp_pk(&u.env.players[s]);
        u.fund(&p, START);
    }
    u
}

impl Usdc {
    fn fund(&mut self, owner: &Pubkey, amount: u64) {
        let ma = self.mint_authority.insecure_clone();
        let create = Instruction {
            program_id: addr(&anchor_spl::associated_token::ID),
            accounts: vec![
                AccountMeta::new(ma.pubkey(), true),
                meta(usdc_ata(owner), true),
                meta(*owner, false),
                meta(USDC_DEVNET, false),
                meta(system_program::ID, false),
                meta(anchor_spl::token::ID, false),
            ],
            data: vec![1], // CreateIdempotent
        };
        let mut data = vec![7u8]; // spl-token MintTo
        data.extend_from_slice(&amount.to_le_bytes());
        let mint_to = Instruction {
            program_id: addr(&anchor_spl::token::ID),
            accounts: vec![meta(USDC_DEVNET, true), meta(usdc_ata(owner), true), AccountMeta::new_readonly(ma.pubkey(), true)],
            data,
        };
        self.env.ok(BASE, &ma, &[create, mint_to], "fund USDC");
    }

    fn player(&self, s: usize) -> Pubkey {
        kp_pk(&self.env.players[s])
    }
    fn stack(&self, s: usize) -> Pubkey {
        stack_pda(&self.env.table(), &self.player(s)).0
    }
    fn usdc(&mut self, owner: &Pubkey) -> u64 {
        token_amount(&mut self.env, BASE, &usdc_ata(owner))
    }
    fn chips(&mut self, target: TransactionTarget, owner: &Pubkey) -> u64 {
        token_amount(&mut self.env, target, &chip_ata(owner))
    }
    fn stacks(&mut self, target: TransactionTarget) -> [u64; MAX_SEATS] {
        let mut out = [0; MAX_SEATS];
        for s in 0..MAX_SEATS {
            let k = self.stack(s);
            out[s] = self.chips(target, &k);
        }
        out
    }

    fn create_ix(&self) -> Instruction {
        let env = &self.env;
        let host = kp_pk(&env.host);
        ix(
            instruction::CreateTokenTable { table_id: env.table_id, buy_in: BUY, market_secs: 0 },
            accounts::CreateTokenTable {
                host,
                config: config_pda(),
                table: env.table(),
                vault: env.vault(),
                hand: env.hand(0),
                payout: token_payout_pda(&env.table()),
                mint: USDC_DEVNET,
                vault_ata: usdc_ata(&env.vault()),
                host_ata: usdc_ata(&host),
                chip_mint: CHIP,
                chip_mint_authority: chip_mint_authority().0,
                stack: self.stack(0),
                stack_ata: chip_ata(&self.stack(0)),
                token_program: anchor_spl::token::ID,
                associated_token_program: anchor_spl::associated_token::ID,
                system_program: system_program::ID,
            },
            vec![],
        )
    }

    fn join_ix(&self, player: &Keypair) -> Instruction {
        let env = &self.env;
        let p = kp_pk(player);
        let stack = stack_pda(&env.table(), &p).0;
        ix(
            instruction::JoinTokenTable {},
            accounts::JoinTokenTable {
                player: p,
                config: config_pda(),
                table: env.table(),
                vault: env.vault(),
                hand: hand_pda(&env.table(), &p).0,
                vault_ata: usdc_ata(&env.vault()),
                player_ata: usdc_ata(&p),
                chip_mint: CHIP,
                chip_mint_authority: chip_mint_authority().0,
                stack,
                stack_ata: chip_ata(&stack),
                token_program: anchor_spl::token::ID,
                associated_token_program: anchor_spl::associated_token::ID,
                system_program: system_program::ID,
            },
            vec![],
        )
    }

    fn seat_all(&mut self) {
        let c = self.create_ix();
        let host = self.env.host.insecure_clone();
        self.env.ok(BASE, &host, &[c], "create_token_table");
        for s in 1..MAX_SEATS {
            let p = self.env.players[s].insecure_clone();
            let j = self.join_ix(&p);
            self.env.ok(BASE, &p, &[j], "join_token_table");
        }
    }

    fn delegate_chips_ix(&self, payer: &Keypair, index: u8) -> Instruction {
        let env = &self.env;
        let payout = token_payout_pda(&env.table());
        let owner = if index == POT { env.vault() } else { self.stack(index as usize) };
        let e = eata(&owner, &CHIP);
        let gv = espl_pda(&[CHIP.as_ref()]);
        ix(
            instruction::DelegateChips { index },
            accounts::DelegateChips {
                payer: kp_pk(payer),
                config: config_pda(),
                table: env.table(),
                buffer_payout: delegate_buffer_pda_from_delegated_account_and_owner_program(&payout, &market_holdem::ID),
                delegation_record_payout: delegation_record_pda_from_delegated_account(&payout),
                delegation_metadata_payout: delegation_metadata_pda_from_delegated_account(&payout),
                payout,
                vault_or_stack: owner,
                owner_ata: chip_ata(&owner),
                owner_eata: e,
                chip_mint: CHIP,
                espl_vault: gv,
                espl_vault_ata: chip_ata(&gv),
                eata_buffer: delegate_buffer_pda_from_delegated_account_and_owner_program(&e, &ESPL),
                eata_record: delegation_record_pda_from_delegated_account(&e),
                eata_metadata: delegation_metadata_pda_from_delegated_account(&e),
                espl_program: ESPL,
                token_program: anchor_spl::token::ID,
                associated_token_program: anchor_spl::associated_token::ID,
                owner_program: market_holdem::ID,
                delegation_program: DELEGATION_PROGRAM_ID,
                system_program: system_program::ID,
            },
            vec![],
        )
    }

    fn start_ix(&self, payer: &Keypair) -> Instruction {
        let payout = token_payout_pda(&self.env.table());
        let mut st = self.env.start_ix(payer);
        st.accounts.extend([meta(payout, false), meta(delegation_record_pda_from_delegated_account(&payout), false)]);
        st
    }

    fn delegate_all(&mut self) {
        let host = self.env.host.insecure_clone();
        for s in 0..MAX_SEATS {
            let d = self.env.delegate_hand_ix(s, &host);
            self.env.ok(BASE, &host, &[d], "delegate_hand");
        }
        for i in 0..=POT {
            let d = self.delegate_chips_ix(&host, i);
            self.env.ok(BASE, &host, &[d], "delegate_chips");
        }
    }

    /// Delegate hands and CHIP, then start.
    fn start(&mut self) {
        self.delegate_all();
        let host = self.env.host.insecure_clone();
        let st = self.start_ix(&host);
        self.env.ok(BASE, &host, &[st], "start_game");
    }

    fn pay_ix(&self, payer: &Keypair) -> Instruction {
        let env = &self.env;
        ix(
            instruction::PayChips {},
            accounts::PayChips {
                payer: kp_pk(payer),
                payout: token_payout_pda(&env.table()),
                vault: env.vault(),
                pot_ata: chip_ata(&env.vault()),
                stack0: self.stack(0),
                stack1: self.stack(1),
                stack2: self.stack(2),
                stack3: self.stack(3),
                stack_ata0: chip_ata(&self.stack(0)),
                stack_ata1: chip_ata(&self.stack(1)),
                stack_ata2: chip_ata(&self.stack(2)),
                stack_ata3: chip_ata(&self.stack(3)),
                token_program: anchor_spl::token::ID,
                magic_program: MAGIC_PROGRAM_ID,
                magic_context: ephemeral_rollups_sdk::consts::MAGIC_CONTEXT_ID,
            },
            vec![],
        )
    }

    /// `pay_chips`, then what the delegation program does when the undelegation lands: close the
    /// record's delegation metadata and record. MagicSVM 0.3.1 leaves them on base and then
    /// re-delegates the account on the next base write (`apply_base_account_state`), which
    /// the devnet validator does not do.
    fn pay(&mut self, payer: &Keypair) {
        let pi = self.pay_ix(payer);
        self.env.ok(ER, payer, &[pi], "pay_chips");
        let payout = token_payout_pda(&self.env.table());
        for k in [delegation_metadata_pda_from_delegated_account(&payout), delegation_record_pda_from_delegated_account(&payout)] {
            self.env.svm.set_account(addr(&k), StockAccount { lamports: 0, data: vec![], owner: addr(&system_program::ID), executable: false, rent_epoch: 0 }).unwrap();
        }
    }

    fn claim_ix(&self, caller: &Keypair, seat: u8, recipient: Pubkey) -> Instruction {
        let env = &self.env;
        ix(
            instruction::ClaimUsdc { seat },
            accounts::ClaimUsdc {
                caller: kp_pk(caller),
                payout: token_payout_pda(&env.table()),
                vault: env.vault(),
                vault_ata: usdc_ata(&env.vault()),
                recipient,
                recipient_ata: usdc_ata(&recipient),
                mint: USDC_DEVNET,
                token_program: anchor_spl::token::ID,
                associated_token_program: anchor_spl::associated_token::ID,
                system_program: system_program::ID,
            },
            vec![],
        )
    }

    /// Every seat claims its own USDC (signed by that seat's wallet, as in the app).
    fn claim_all(&mut self) {
        for s in 0..MAX_SEATS {
            let p = self.env.players[s].insecure_clone();
            let c = self.claim_ix(&p, s as u8, kp_pk(&p));
            self.env.ok(BASE, &p, &[c], "claim_usdc");
        }
    }

    fn read_payout(&self, target: TransactionTarget) -> TokenPayout {
        let a = self.env.svm.get_account_for(target, &addr(&token_payout_pda(&self.env.table()))).expect("TokenPayout");
        TokenPayout::try_deserialize(&mut &a.data[..]).unwrap()
    }

    fn cancel_ix(&self, caller: &Keypair, seats: usize) -> Instruction {
        let env = &self.env;
        let mut extra = vec![];
        for s in 0..seats {
            let p = self.player(s);
            let st = self.stack(s);
            extra.extend([meta(p, true), meta(env.hand(s), true), meta(usdc_ata(&p), true), meta(st, false), meta(chip_ata(&st), true)]);
        }
        ix(
            instruction::CancelTable {},
            accounts::CancelTable {
                caller: kp_pk(caller),
                config: config_pda(),
                table: env.table(),
                vault: env.vault(),
                system_program: system_program::ID,
                mint: Some(USDC_DEVNET),
                vault_ata: Some(usdc_ata(&env.vault())),
                token_program: Some(anchor_spl::token::ID),
                associated_token_program: Some(anchor_spl::associated_token::ID),
                chip_mint: Some(CHIP),
            },
            extra,
        )
    }
}

fn token_amount(env: &mut Env, target: TransactionTarget, account: &Pubkey) -> u64 {
    let a = env.svm.get_account_for(target, &addr(account));
    a.filter(|a| a.data.len() >= 72).map(|a| u64::from_le_bytes(a.data[64..72].try_into().unwrap())).unwrap_or(0)
}

fn start_price(i: usize) -> i64 {
    1_000_000_000 + 7_910 * i as i64
}

fn deal_and_open(env: &mut Env) -> Vec<Pubkey> {
    let host = env.host.insecure_clone();
    let deal = env.deal_ix(&host, 7);
    env.ok(ER, &host, &[deal], "deal");
    env.fulfill_vrf();
    env.set_feeds(start_price, NOW - 1);
    let feeds = dealt_feeds(env.read_table(ER).dealt_mask);
    let ob = env.open_betting_ix(&host, &feeds);
    env.ok(ER, &host, &[ob], "open_betting");
    feeds
}

#[test]
fn deposit_bet_fold_and_claim_usdc() {
    let mut u = usdc_env(50);
    u.seat_all();
    let vault = u.env.vault();
    // every deposit: 0.5 USDC into the escrow, 24 CHIP into the seat's stack
    assert_eq!(u.usdc(&vault), 4 * BUY);
    for s in 0..MAX_SEATS {
        let p = u.player(s);
        assert_eq!(u.usdc(&p), START - BUY, "seat {s} paid 0.5 USDC");
    }
    assert_eq!(u.stacks(BASE), [24 * C; 4], "24 CHIP each");
    let t = u.env.read_table(BASE);
    assert_eq!((t.token_mint, t.chip_mint, t.buy_in, t.unit, t.chip_unit), (USDC_DEVNET, CHIP, BUY, U, C));

    // a second seat for the same wallet, a SOL join, and a start before the CHIP is in eSPL fail
    let p1 = u.env.players[1].insecure_clone();
    let j = u.join_ix(&p1);
    assert!(u.env.send(BASE, &p1, &[j]).is_err(), "one seat per wallet");
    let stranger = Keypair::new();
    u.env.svm.airdrop(&stranger.pubkey(), LAMPORTS_PER_SOL).unwrap();
    let j = u.env.join_ix(&stranger);
    assert_err_contains(u.env.send(BASE, &stranger, &[j]), "WrongTableKind");
    let host = u.env.host.insecure_clone();
    for s in 0..MAX_SEATS {
        let d = u.env.delegate_hand_ix(s, &host);
        u.env.ok(BASE, &host, &[d], "delegate_hand");
    }
    for i in 0..POT {
        let d = u.delegate_chips_ix(&host, i);
        u.env.ok(BASE, &host, &[d], "delegate_chips");
    }
    let st = u.start_ix(&host);
    assert_err_contains(u.env.send(BASE, &host, &[st]), "ChipsNotReady");
    let d = u.delegate_chips_ix(&host, POT);
    u.env.ok(BASE, &host, &[d], "delegate_chips pot");
    let d = u.delegate_chips_ix(&host, 2);
    u.env.ok(BASE, &host, &[d], "delegate_chips again (idempotent)");
    let st = u.start_ix(&host);
    u.env.ok(BASE, &host, &[st], "start_game");
    assert_eq!(u.stacks(ER), [24 * C; 4], "stacks on the ER");
    assert_eq!(u.usdc(&vault), 4 * BUY, "USDC never left the escrow");

    deal_and_open(&mut u.env);
    // the act on a token table needs the CHIP accounts
    let t = u.env.read_table(ER);
    let actor = u.env.players[t.to_act as usize].insecure_clone();
    let mut bare = u.env.act_ix(&actor, Bet, None);
    bare.accounts.truncate(3);
    while bare.accounts.len() < 7 {
        bare.accounts.push(AccountMeta::new_readonly(addr(&market_holdem::ID), false));
    }
    assert_err_contains(u.env.send(ER, &actor, &[bare]), "BadTokenAccounts");

    // seat 1 bets (ante + 1 = 2 units), seat 2 raises (3), seats 3 and 0 fold (ante only), and
    // seat 1 folds having put in 2 units
    assert_eq!(t.to_act, 1);
    u.env.play(&[Bet, Raise, Fold, Fold, Fold]);
    assert_eq!(u.stacks(ER), [23 * C, 22 * C, 21 * C, 23 * C], "every bet moved in CHIP");
    assert_eq!(u.chips(ER, &vault), 7 * C, "the pot");
    let pi = u.pay_ix(&host);
    assert_err_contains(u.env.send(ER, &host, &[pi]), "NotSettled");
    let s = u.env.settle_ix_with(&host, &[], Some(token_payout_pda(&u.env.table())));
    u.env.ok(ER, &host, &[s], "settle");
    let t = u.env.read_table(BASE);
    assert_eq!((t.phase, t.winners, t.pot), (Phase::Settled, 0b0100, 7 * U));

    // claims wait for the CHIP payout
    let c = u.claim_ix(&p1, 1, u.player(1));
    assert!(u.env.send(BASE, &p1, &[c]).is_err(), "nothing to claim before pay_chips");
    u.pay(&host);
    assert_eq!(u.stacks(ER), [23 * C, 22 * C, 28 * C, 23 * C], "seat 2 took the 7-CHIP pot");
    assert_eq!(u.chips(ER, &vault), 0);
    let p = u.read_payout(BASE);
    assert!(p.paid, "record committed to base");
    // the user's example: 2 units in, folded, 22 units (+ the 8 base units of dust) refundable
    let expected = [23 * U + DUST, 22 * U + DUST, 21 * U + DUST + 7 * U, 23 * U + DUST];
    assert_eq!(p.amounts, expected);
    assert_eq!(p.chips, [23 * C, 22 * C, 28 * C, 23 * C]);
    assert_eq!(expected.iter().sum::<u64>(), 4 * BUY, "every base unit accounted for");

    u.claim_all();
    for s in 0..MAX_SEATS {
        let w = u.player(s);
        assert_eq!(u.usdc(&w), START - BUY + expected[s], "seat {s} wallet");
    }
    assert_eq!(u.usdc(&vault), 0, "escrow empty");
    // no second claim, no claim to someone else, no SOL payout path
    u.env.svm.expire_blockhash_for(BASE);
    let c = u.claim_ix(&p1, 1, u.player(1));
    assert_err_contains(u.env.send(BASE, &p1, &[c]), "AlreadyClaimed");
    let c = u.claim_ix(&stranger, 0, kp_pk(&stranger));
    assert!(u.env.send(BASE, &stranger, &[c]).is_err(), "claim to a wallet that isn't the seat");
    let cp = u.env.claim_payout_ix();
    assert_err_contains(u.env.send(BASE, &host, &[cp]), "WrongTableKind");
    let pi = u.pay_ix(&host);
    assert!(u.env.send(ER, &host, &[pi]).is_err(), "no second payout");
}

#[test]
fn commission_comes_off_the_winner_and_goes_to_the_treasury() {
    let mut u = usdc_env(51);
    let admin = u.env.admin.insecure_clone();
    let mut args = u.env.config_args();
    args.rake_bps = 500;
    args.rake_cap = u64::MAX;
    args.treasury = kp_pk(&u.treasury);
    let sc = u.env.set_config_ix(&admin, args.clone());
    u.env.ok(BASE, &admin, &[sc], "set_config 5 %");
    u.seat_all();
    // terms changed after creation don't touch this table
    args.rake_bps = 1_000;
    let sc = u.env.set_config_ix(&admin, args);
    u.env.ok(BASE, &admin, &[sc], "set_config 10 %");
    u.start();
    deal_and_open(&mut u.env);
    u.env.play(&[Bet, Fold, Fold, Fold]);
    let host = u.env.host.insecure_clone();
    let s = u.env.settle_ix_with(&host, &[], Some(token_payout_pda(&u.env.table())));
    u.env.ok(ER, &host, &[s], "settle");
    u.pay(&host);
    let p = u.read_payout(BASE);
    let rake = 5 * U * 500 / 10_000;
    assert_eq!(p.rake, rake);
    assert_eq!(p.amounts, [23 * U + DUST, 22 * U + DUST + 5 * U - rake, 23 * U + DUST, 23 * U + DUST]);
    assert_eq!(p.chips[1], 27 * C, "the winner still gets the whole CHIP pot");
    u.claim_all();
    let tk = kp_pk(&u.treasury);
    let c = u.claim_ix(&host, TREASURY, tk);
    u.env.ok(BASE, &host, &[c], "treasury claim");
    assert_eq!(u.usdc(&tk), rake);
    let vault = u.env.vault();
    assert_eq!(u.usdc(&vault), 0);
}

#[test]
fn showdown_with_all_feeds_pays_the_best_hand() {
    let mut u = usdc_env(52);
    u.seat_all();
    u.start();
    let feeds = deal_and_open(&mut u.env);
    assert_eq!(feeds.len(), 12);
    // round 1: bet, call, call, call; rounds 2–3 checked through
    u.env.play(&[Bet, Call, Call, Call]);
    u.env.play(&[Check; 8]);
    assert_eq!(u.env.read_table(ER).phase, Phase::Showdown);
    u.env.set_feeds(|i| start_price(i) + 1_000 * i as i64, NOW);
    let host = u.env.host.insecure_clone();
    let s = u.env.settle_ix_with(&host, &feeds, Some(token_payout_pda(&u.env.table())));
    u.env.ok(ER, &host, &[s], "settle with 12 feeds + TokenPayout");
    u.pay(&host);
    let p = u.read_payout(BASE);
    let t = u.env.read_table(BASE);
    assert_eq!(p.winners, t.winners);
    let n = t.winners.count_ones() as u64;
    for s in 0..MAX_SEATS {
        let won = t.winners & (1 << s) != 0;
        let chips = 22 * C + if won { 8 * C / n } else { 0 };
        assert!(p.chips[s] == chips || (won && p.chips[s] > chips), "seat {s} chips");
    }
    u.claim_all();
    let total: u64 = (0..MAX_SEATS).map(|s| { let w = u.player(s); u.usdc(&w) }).sum();
    assert_eq!(total, 4 * START, "all four wallets together end where they started");
}

#[test]
fn cancel_refunds_usdc_and_burns_the_chip() {
    let mut u = usdc_env(53);
    let host = u.env.host.insecure_clone();
    let c = u.create_ix();
    u.env.ok(BASE, &host, &[c], "create_token_table");
    let p1 = u.env.players[1].insecure_clone();
    let j = u.join_ix(&p1);
    u.env.ok(BASE, &p1, &[j], "join_token_table");
    // the SOL refund layout (2 accounts per seat) is refused
    let ci = cancel_ix(&u.env, &host, 2);
    assert_err_contains(u.env.send(BASE, &host, &[ci]), "BadRefundAccounts");
    // a non-host can't cancel before the timeout
    let ci = u.cancel_ix(&p1, 2);
    assert_err_contains(u.env.send(BASE, &p1, &[ci]), "CancelTooEarly");
    let ci = u.cancel_ix(&host, 2);
    u.env.ok(BASE, &host, &[ci], "cancel_table");
    assert_eq!(u.env.read_table(BASE).phase, Phase::Cancelled);
    for s in 0..2 {
        let p = u.player(s);
        assert_eq!(u.usdc(&p), START, "seat {s} refunded");
        let st = u.stack(s);
        assert_eq!(u.chips(BASE, &st), 0, "seat {s} CHIP burned");
    }
    let vault = u.env.vault();
    assert_eq!(u.usdc(&vault), 0);
}

#[test]
fn a_griefed_chip_account_blocks_the_start_but_not_the_refund() {
    let mut u = usdc_env(54);
    u.seat_all();
    // a stranger creates seat 2's stack eATA and delegates it to a validator of their choice
    let griefer = Keypair::new();
    u.env.svm.airdrop(&griefer.pubkey(), LAMPORTS_PER_SOL).unwrap();
    let owner = u.stack(2);
    let e = eata(&owner, &CHIP);
    let init = Instruction {
        program_id: addr(&ESPL),
        accounts: vec![meta(e, true), AccountMeta::new(griefer.pubkey(), true), meta(owner, false), meta(CHIP, false), meta(system_program::ID, false)],
        data: vec![0],
    };
    let mut data = vec![4];
    data.extend_from_slice(Pubkey::new_unique().as_ref());
    let delegate = Instruction {
        program_id: addr(&ESPL),
        accounts: vec![
            AccountMeta::new(griefer.pubkey(), true),
            meta(e, true),
            meta(ESPL, false),
            meta(delegate_buffer_pda_from_delegated_account_and_owner_program(&e, &ESPL), true),
            meta(delegation_record_pda_from_delegated_account(&e), true),
            meta(delegation_metadata_pda_from_delegated_account(&e), true),
            meta(DELEGATION_PROGRAM_ID, false),
            meta(system_program::ID, false),
        ],
        data,
    };
    u.env.ok(BASE, &griefer, &[init, delegate], "griefer delegates a stack eATA elsewhere");
    let host = u.env.host.insecure_clone();
    let d = u.delegate_chips_ix(&host, 2);
    assert_err_contains(u.env.send(BASE, &host, &[d]), "ChipsGriefed");
    // the USDC never left the escrow, so the table still refunds in full
    let ci = u.cancel_ix(&host, MAX_SEATS);
    u.env.ok(BASE, &host, &[ci], "cancel_table");
    for s in 0..MAX_SEATS {
        let p = u.player(s);
        assert_eq!(u.usdc(&p), START, "seat {s} refunded");
    }
}

#[test]
fn a_stuck_game_is_voided_and_everyone_claims_the_full_buy_in() {
    let mut u = usdc_env(55);
    u.seat_all();
    u.start();
    deal_and_open(&mut u.env);
    // a bet and a call go in, then the crank stops and nobody acts again
    u.env.play(&[Bet, Call]);
    let host = u.env.host.insecure_clone();
    let payout = Some(token_payout_pda(&u.env.table()));
    let s = u.env.settle_ix_with(&host, &[], payout);
    assert_err_contains(u.env.send(ER, &host, &[s]), "VoidTooEarly");
    u.env.advance_time(VOID_AFTER_SECS);
    let s = u.env.settle_ix_with(&host, &[], payout);
    u.env.ok(ER, &host, &[s], "settle (void)");
    assert!(u.env.read_table(BASE).voided);
    u.pay(&host);
    assert_eq!(u.stacks(ER), [24 * C; 4], "CHIP handed back");
    let p = u.read_payout(BASE);
    assert!(p.voided);
    assert_eq!((p.amounts, p.rake), ([BUY; 4], 0));
    u.claim_all();
    for s in 0..MAX_SEATS {
        let w = u.player(s);
        assert_eq!(u.usdc(&w), START, "seat {s} got all 0.5 USDC back");
    }
}

#[test]
fn a_game_stuck_in_dealing_is_voided_too() {
    let mut u = usdc_env(56);
    u.seat_all();
    u.start();
    let host = u.env.host.insecure_clone();
    // VRF never answers
    let deal = u.env.deal_ix(&host, 7);
    u.env.ok(ER, &host, &[deal], "deal");
    u.env.advance_time(VOID_AFTER_SECS);
    let s = u.env.settle_ix_with(&host, &[], Some(token_payout_pda(&u.env.table())));
    u.env.ok(ER, &host, &[s], "settle (void, no crank)");
    u.pay(&host);
    u.claim_all();
    for s in 0..MAX_SEATS {
        let w = u.player(s);
        assert_eq!(u.usdc(&w), START);
    }
}

#[test]
fn a_sol_game_with_dead_price_feeds_is_voided() {
    let mut env = Env::new(57);
    let feeds = env.to_betting(start_price);
    env.play(&[Check; 12]);
    assert_eq!(env.read_table(ER).phase, Phase::Showdown);
    let host = env.host.insecure_clone();
    // the feeds stop updating: settle fails until the void deadline, then refunds
    env.advance_time(120);
    let s = env.settle_ix(&host, &feeds);
    assert_err_contains(env.send(ER, &host, &[s]), "StalePrice");
    env.advance_time(VOID_AFTER_SECS);
    let top = env.top_up_escrow_ix(&host, 10_000_000);
    env.ok(BASE, &host, &[top], "top up payout escrow");
    let before = env.balances();
    let s = env.settle_ix(&host, &feeds);
    env.ok(ER, &host, &[s], "settle (void)");
    let t = env.read_table(BASE);
    assert!(t.voided && t.phase == Phase::Settled);
    if env.vault_balance() > 0 {
        let cp = env.claim_payout_ix();
        env.ok(BASE, &host, &[cp], "claim_payout");
    }
    let after = env.balances();
    for s in 0..MAX_SEATS {
        assert!(after[s] >= before[s] + BUY_IN - 10_000, "seat {s} got its buy-in back");
    }
}

#[test]
fn demo_tables_escrow_nothing() {
    let mut env = Env::new(58);
    let host = env.host.insecure_clone();
    let c = ix(
        instruction::CreateDemoTable { table_id: env.table_id, market_secs: 0 },
        accounts::CreateTable { host: kp_pk(&host), config: config_pda(), table: env.table(), vault: env.vault(), hand: env.hand(0), system_program: system_program::ID },
        vec![],
    );
    env.ok(BASE, &host, &[c], "create_demo_table");
    for s in 1..MAX_SEATS {
        let p = env.players[s].insecure_clone();
        let j = env.join_ix(&p);
        env.ok(BASE, &p, &[j], "join demo");
    }
    let t = env.read_table(BASE);
    assert_eq!((t.token_mint, t.buy_in, t.seat_count), (DEMO_CREDITS, DEMO_BUY_IN, 4));
    assert_eq!(env.vault_balance(), 0, "no stake escrowed");
    for s in 0..MAX_SEATS {
        let d = env.delegate_hand_ix(s, &host);
        env.ok(BASE, &host, &[d], "delegate_hand");
    }
    let st = env.start_ix(&host);
    env.ok(BASE, &host, &[st], "start_game");
    deal_and_open(&mut env);
    env.play(&[Bet, Fold, Fold, Fold]);
    let s = env.settle_ix(&host, &[]);
    env.ok(ER, &host, &[s], "settle (no payout action)");
    let t = env.read_table(BASE);
    assert_eq!((t.phase, t.winners), (Phase::Settled, 0b0010));
    let cp = env.claim_payout_ix();
    assert_err_contains(env.send(BASE, &host, &[cp]), "WrongTableKind");
}

#[test]
fn config_needs_the_upgrade_authority_and_sane_values() {
    let mut env = Env::bare(59);
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), LAMPORTS_PER_SOL).unwrap();
    let mut args = env.config_args();
    let i = env.init_config_ix(&stranger, args.clone());
    assert_err_contains(env.send(BASE, &stranger, &[i]), "NotUpgradeAuthority");
    // no table can exist before the config
    let c = env.create_ix();
    let host = env.host.insecure_clone();
    assert!(env.send(BASE, &host, &[c]).is_err());
    let admin = env.admin.insecure_clone();
    let i = env.init_config_ix(&admin, args.clone());
    env.ok(BASE, &admin, &[i], "init_config");
    env.svm.expire_blockhash_for(BASE);
    let i = env.init_config_ix(&admin, args.clone());
    assert!(env.send(BASE, &admin, &[i]).is_err(), "init twice");
    // the commission is capped at 10 % and needs a treasury; CHIP can't be USDC
    args.rake_bps = 1_001;
    args.treasury = Pubkey::new_unique();
    let sc = env.set_config_ix(&admin, args.clone());
    assert_err_contains(env.send(BASE, &admin, &[sc]), "BadConfig");
    args.rake_bps = 100;
    args.treasury = Pubkey::default();
    let sc = env.set_config_ix(&admin, args.clone());
    assert_err_contains(env.send(BASE, &admin, &[sc]), "BadConfig");
    let mut same = env.config_args();
    same.chip_mint = same.token_mint;
    let sc = env.set_config_ix(&admin, same);
    assert_err_contains(env.send(BASE, &admin, &[sc]), "BadConfig");
    // only the admin can change it; the admin can hand it over (to the multisig)
    let sc = env.set_config_ix(&stranger, env.config_args());
    assert_err_contains(env.send(BASE, &stranger, &[sc]), "NotAdmin");
    let mut handover = env.config_args();
    handover.admin = kp_pk(&stranger);
    let sc = env.set_config_ix(&admin, handover);
    env.ok(BASE, &admin, &[sc], "hand admin over");
    assert_eq!(env.read_config().admin, kp_pk(&stranger));
    let sp = env.set_paused_ix(&admin, true);
    assert_err_contains(env.send(BASE, &admin, &[sp]), "NotAdmin");
}

#[test]
fn a_deposit_in_the_wrong_mint_is_refused() {
    let mut u = usdc_env(60);
    let host = u.env.host.insecure_clone();
    let c = u.create_ix();
    u.env.ok(BASE, &host, &[c], "create_token_table");
    // seat 1 pays from a CHIP account instead of USDC
    let p1 = u.env.players[1].insecure_clone();
    let mut j = u.join_ix(&p1);
    let pa = addr(&usdc_ata(&kp_pk(&p1)));
    let i = j.accounts.iter().position(|m| m.pubkey == pa).unwrap();
    j.accounts[i].pubkey = addr(&chip_ata(&u.stack(0)));
    assert!(u.env.send(BASE, &p1, &[j]).is_err());
    // and a table in any other mint can't be created
    let mut c2 = u.create_ix();
    c2.accounts[6].pubkey = addr(&CHIP);
    assert!(u.env.send(BASE, &host, &[c2]).is_err());
}

#[test]
fn pause_stops_new_games_but_never_refunds() {
    let mut env = Env::new(61);
    let host = env.host.insecure_clone();
    let c = env.create_ix();
    env.ok(BASE, &host, &[c], "create_table");
    let admin = env.admin.insecure_clone();
    let sp = env.set_paused_ix(&admin, true);
    env.ok(BASE, &admin, &[sp], "pause");
    assert!(env.read_config().paused);
    let p1 = env.players[1].insecure_clone();
    let j = env.join_ix(&p1);
    assert_err_contains(env.send(BASE, &p1, &[j]), "Paused");
    // while paused anyone may cancel a waiting table at once, and the host is refunded
    let before = env.svm.get_balance(&host.pubkey()).unwrap();
    let ci = cancel_ix(&env, &p1, 1);
    env.ok(BASE, &p1, &[ci], "cancel while paused (not the host, before the timeout)");
    assert!(env.svm.get_balance(&host.pubkey()).unwrap() >= before + BUY_IN);
    let sp = env.set_paused_ix(&admin, false);
    env.ok(BASE, &admin, &[sp], "unpause");
    assert!(!env.read_config().paused);
}

#[test]
fn hands_only_go_to_the_configured_validator() {
    let mut env = Env::new(62);
    env.seat_all();
    let host = env.host.insecure_clone();
    let mut d = env.delegate_hand_ix(0, &host);
    let last = d.accounts.len() - 1;
    d.accounts[last].pubkey = addr(&Pubkey::new_unique());
    assert_err_contains(env.send(BASE, &host, &[d]), "WrongValidator");
}

