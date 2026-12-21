/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/market_holdem.json`.
 */
export type MarketHoldem = {
  "address": "HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ",
  "metadata": {
    "name": "marketHoldem",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Market Hold'em: poker where the cards are tokens and the market is the dealer"
  },
  "instructions": [
    {
      "name": "act",
      "docs": [
        "Take an action for the seat to act. Signed by that seat's wallet or by a session key the",
        "wallet created for this program (gum SessionTokenV2)."
      ],
      "discriminator": [
        114,
        158,
        229,
        112,
        242,
        50,
        227,
        5
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "sessionToken",
          "optional": true
        },
        {
          "name": "stack",
          "optional": true
        },
        {
          "name": "stackAta",
          "writable": true,
          "optional": true
        },
        {
          "name": "potAta",
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram",
          "optional": true,
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "action",
          "type": {
            "defined": {
              "name": "action"
            }
          }
        }
      ]
    },
    {
      "name": "callbackDeal",
      "docs": [
        "VRF callback (`#[vrf_callback]` checks the scoped VRF identity signer). Shuffles the deck",
        "and writes 3 distinct tokens into each private hand. Idempotent: a stale or duplicate",
        "fulfillment is rejected."
      ],
      "discriminator": [
        180,
        17,
        166,
        178,
        30,
        59,
        141,
        223
      ],
      "accounts": [
        {
          "name": "vrfProgramIdentity",
          "docs": [
            "Scoped VRF identity PDA, bound to this program. Its presence as a signer proves",
            "the callback was issued by the VRF program for this program."
          ],
          "signer": true,
          "address": "iBBnyKHVk7MUUzG2Qfj4SDjUAqYoX21WxXVYyc8Qr7S"
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand0",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [0]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand1",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [1]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand2",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [2]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand3",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [3]",
                "account": "table"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "randomness",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "nonce",
          "type": "u8"
        }
      ]
    },
    {
      "name": "cancelTable",
      "docs": [
        "Refund everyone if the table never started. Host: any time while waiting. Anyone: after",
        "`CANCEL_TIMEOUT_SECS`, or at once while new games are paused. Remaining accounts: (wallet,",
        "hand) per seat, in order; (wallet, hand, token ATA) on a token table, which also passes",
        "the optional token accounts. Demo tables have nothing to refund but the hands' rent."
      ],
      "discriminator": [
        242,
        161,
        251,
        74,
        29,
        143,
        155,
        203
      ],
      "accounts": [
        {
          "name": "caller",
          "docs": [
            "Pays for any token ATA a player closed since joining."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "docs": [
            "Read for `paused` (a pause lets anyone cancel at once)."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        },
        {
          "name": "mint",
          "optional": true
        },
        {
          "name": "vaultAta",
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram",
          "optional": true,
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "optional": true,
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "chipMint",
          "writable": true,
          "optional": true
        }
      ],
      "args": []
    },
    {
      "name": "claimPayout",
      "docs": [
        "Base layer, permissionless fallback if the Magic Action did not run. Idempotent."
      ],
      "discriminator": [
        127,
        240,
        132,
        62,
        227,
        198,
        146,
        133
      ],
      "accounts": [
        {
          "name": "table"
        },
        {
          "name": "vault",
          "writable": true
        },
        {
          "name": "seat0",
          "writable": true
        },
        {
          "name": "seat1",
          "writable": true
        },
        {
          "name": "seat2",
          "writable": true
        },
        {
          "name": "seat3",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "claimUsdc",
      "docs": [
        "Base layer, after `pay_chips` reached base: send seat `seat` (0–3; 4 = the treasury's",
        "commission) its USDC from the escrow, once. Anyone may call it; the USDC only goes to",
        "that seat's own wallet."
      ],
      "discriminator": [
        43,
        131,
        9,
        102,
        229,
        140,
        91,
        141
      ],
      "accounts": [
        {
          "name": "caller",
          "docs": [
            "Pays for the recipient's ATA if it has none."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "payout",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  97,
                  121,
                  111,
                  117,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "payout.table",
                "account": "tokenPayout"
              }
            ]
          }
        },
        {
          "name": "vault",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "payout.table",
                "account": "tokenPayout"
              }
            ]
          }
        },
        {
          "name": "vaultAta",
          "writable": true
        },
        {
          "name": "recipient"
        },
        {
          "name": "recipientAta",
          "writable": true
        },
        {
          "name": "mint"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        }
      ]
    },
    {
      "name": "createDemoTable",
      "docs": [
        "A practice table for virtual credits: every seat starts with the same 24 credits and no",
        "stake is escrowed (players still pay rent and fees in SOL). Joined with `join_table`."
      ],
      "discriminator": [
        182,
        120,
        96,
        59,
        73,
        34,
        52,
        80
      ],
      "accounts": [
        {
          "name": "host",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "arg",
                "path": "tableId"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "hand",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "host"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "tableId",
          "type": "u64"
        },
        {
          "name": "marketSecs",
          "type": "u32"
        }
      ]
    },
    {
      "name": "createTable",
      "docs": [
        "Create a table; the host takes seat 0 and deposits the buy-in into the vault."
      ],
      "discriminator": [
        214,
        142,
        131,
        250,
        242,
        83,
        135,
        185
      ],
      "accounts": [
        {
          "name": "host",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "arg",
                "path": "tableId"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "hand",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "host"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "tableId",
          "type": "u64"
        },
        {
          "name": "buyIn",
          "type": "u64"
        },
        {
          "name": "marketSecs",
          "type": "u32"
        }
      ]
    },
    {
      "name": "createTokenTable",
      "docs": [
        "`create_table` for USDC: the buy-in goes into the vault's USDC ATA (where it stays until",
        "claimed or refunded) and mints the host's 24 CHIP stack. The commission terms are copied",
        "from the config."
      ],
      "discriminator": [
        93,
        97,
        232,
        210,
        130,
        3,
        65,
        179
      ],
      "accounts": [
        {
          "name": "host",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "arg",
                "path": "tableId"
              }
            ]
          }
        },
        {
          "name": "vault",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "hand",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "host"
              }
            ]
          }
        },
        {
          "name": "payout",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  97,
                  121,
                  111,
                  117,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "vaultAta",
          "docs": [
            "The USDC escrow: every buy-in until it is claimed or refunded. Never delegated."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "vault"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "hostAta",
          "writable": true
        },
        {
          "name": "chipMint",
          "writable": true
        },
        {
          "name": "chipMintAuthority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  104,
                  105,
                  112,
                  45,
                  109,
                  105,
                  110,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "stack",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  99,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "host"
              }
            ]
          }
        },
        {
          "name": "stackAta",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "stack"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "chipMint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "tableId",
          "type": "u64"
        },
        {
          "name": "buyIn",
          "type": "u64"
        },
        {
          "name": "marketSecs",
          "type": "u32"
        }
      ]
    },
    {
      "name": "deal",
      "docs": [
        "Make every hand private to its owner (idempotent), then request the VRF deal through the",
        "delegated ephemeral queue. Permissions are created in the same transaction as the request,",
        "so no hand is ever written while readable."
      ],
      "discriminator": [
        128,
        0,
        138,
        208,
        72,
        249,
        203,
        239
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand0",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [0]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand1",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [1]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand2",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [2]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand3",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [3]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "permission0",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "hand0"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permission1",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "hand1"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permission2",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "hand2"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permission3",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "hand3"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permissionProgram",
          "address": "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1"
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "address": "MagicVau1t999999999999999999999999999999999"
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "oracleQueue",
          "writable": true
        },
        {
          "name": "programIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "vrfProgram",
          "address": "Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz"
        },
        {
          "name": "slotHashes",
          "address": "SysvarS1otHashes111111111111111111111111111"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "clientSeed",
          "type": "u8"
        }
      ]
    },
    {
      "name": "delegateChips",
      "docs": [
        "Once a token table is full: put one CHIP account into eSPL on the configured validator.",
        "`index` 0–3 is that seat's stack (its 24 CHIP are deposited into the stack's eATA, which",
        "is then delegated); 4 is the pot (the vault's empty CHIP eATA). The call that completes",
        "all five also delegates the table's `TokenPayout`. Permissionless and idempotent; all five",
        "must be done before `start_game`. If someone else created or delegated one of these eATAs",
        "first, it fails with `ChipsGriefed`: cancel the table (every USDC is refunded)."
      ],
      "discriminator": [
        188,
        145,
        170,
        18,
        159,
        250,
        172,
        212
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "table",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "bufferPayout",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "payout"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                241,
                245,
                105,
                229,
                225,
                235,
                51,
                241,
                70,
                176,
                151,
                248,
                117,
                29,
                219,
                193,
                202,
                137,
                125,
                35,
                24,
                78,
                140,
                136,
                247,
                53,
                181,
                78,
                124,
                234,
                39,
                173
              ]
            }
          }
        },
        {
          "name": "delegationRecordPayout",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "payout"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataPayout",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "payout"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "payout",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  97,
                  121,
                  111,
                  117,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "vaultOrStack"
        },
        {
          "name": "ownerAta",
          "writable": true
        },
        {
          "name": "ownerEata",
          "writable": true
        },
        {
          "name": "chipMint"
        },
        {
          "name": "esplVault",
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "table.chip_mint",
                "account": "table"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                6,
                128,
                200,
                234,
                115,
                202,
                172,
                225,
                29,
                240,
                193,
                184,
                192,
                229,
                47,
                173,
                17,
                234,
                44,
                108,
                0,
                194,
                128,
                125,
                224,
                239,
                6,
                229,
                135,
                199,
                95,
                71
              ]
            }
          }
        },
        {
          "name": "esplVaultAta",
          "writable": true
        },
        {
          "name": "eataBuffer",
          "writable": true
        },
        {
          "name": "eataRecord",
          "writable": true
        },
        {
          "name": "eataMetadata",
          "writable": true
        },
        {
          "name": "esplProgram",
          "address": "SPLxh1LVZzEkX99H6rqYizhytLWPZVV296zyYDPagv2"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "ownerProgram",
          "address": "HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "index",
          "type": "u8"
        }
      ]
    },
    {
      "name": "delegateHand",
      "docs": [
        "Delegate one seat's `Hand` to the ER validator given as remaining account 0, which must be",
        "the configured one (the TEE). Permissionless once the table is full."
      ],
      "discriminator": [
        67,
        78,
        31,
        57,
        218,
        26,
        110,
        74
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "table",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "bufferHand",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "hand"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                241,
                245,
                105,
                229,
                225,
                235,
                51,
                241,
                70,
                176,
                151,
                248,
                117,
                29,
                219,
                193,
                202,
                137,
                125,
                35,
                24,
                78,
                140,
                136,
                247,
                53,
                181,
                78,
                124,
                234,
                39,
                173
              ]
            }
          }
        },
        {
          "name": "delegationRecordHand",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "hand"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataHand",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "hand"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "hand",
          "writable": true
        },
        {
          "name": "ownerProgram",
          "address": "HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        }
      ]
    },
    {
      "name": "initConfig",
      "docs": [
        "Create the program config. Only the program's upgrade authority can, once."
      ],
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "programData"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "configArgs"
            }
          }
        }
      ]
    },
    {
      "name": "joinTable",
      "docs": [
        "Take the next free seat and deposit the buy-in (SOL tables), or just sit down (demo)."
      ],
      "discriminator": [
        14,
        117,
        84,
        51,
        95,
        146,
        171,
        70
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "hand",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "player"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "joinTokenTable",
      "docs": [
        "`join_table` for a token table: the same deposit, the same 24 CHIP. One seat per wallet",
        "(the hand and stack accounts are per wallet and created here, so a second join fails)."
      ],
      "discriminator": [
        31,
        200,
        236,
        122,
        114,
        184,
        154,
        70
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "vault",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "hand",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "player"
              }
            ]
          }
        },
        {
          "name": "vaultAta",
          "writable": true
        },
        {
          "name": "playerAta",
          "writable": true
        },
        {
          "name": "chipMint",
          "writable": true
        },
        {
          "name": "chipMintAuthority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  104,
                  105,
                  112,
                  45,
                  109,
                  105,
                  110,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "stack",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  99,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "player"
              }
            ]
          }
        },
        {
          "name": "stackAta",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "stack"
              },
              {
                "kind": "account",
                "path": "tokenProgram"
              },
              {
                "kind": "account",
                "path": "chipMint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "openBetting",
      "docs": [
        "Snapshot the oracle start price of every dealt token, collect antes, open round 1 and start",
        "the Hydra crank that enforces turn timeouts.",
        "Remaining accounts: the dealt tokens' feed accounts in ascending token-index order.",
        "",
        "Kept separate from the VRF callback so the callback stays small (5 accounts) instead of",
        "carrying all 16 feed accounts through the oracle's fulfillment transaction. Permissionless;",
        "clients and bots call it right after `Dealt`."
      ],
      "discriminator": [
        56,
        252,
        59,
        239,
        115,
        210,
        82,
        222
      ],
      "accounts": [
        {
          "name": "payer",
          "signer": true
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "crank",
          "writable": true
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "address": "MagicVau1t999999999999999999999999999999999"
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "hydraProgram",
          "address": "eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf"
        }
      ],
      "args": []
    },
    {
      "name": "payChips",
      "docs": [
        "Pay a settled token table's CHIP on the ER: what antes and timeouts still owe moves to",
        "the pot, the pot goes to the winners' stacks (back to everyone on a void), and the USDC",
        "each seat may claim is fixed in `TokenPayout`, which is committed to base. Permissionless;",
        "once per table."
      ],
      "discriminator": [
        145,
        249,
        86,
        253,
        137,
        64,
        238,
        14
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "payout",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  97,
                  121,
                  111,
                  117,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "payout.table",
                "account": "tokenPayout"
              }
            ]
          }
        },
        {
          "name": "vault",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "payout.table",
                "account": "tokenPayout"
              }
            ]
          }
        },
        {
          "name": "potAta",
          "docs": [
            "The pot (the vault's delegated CHIP eATA, materialized at its canonical ATA)."
          ],
          "writable": true
        },
        {
          "name": "stack0"
        },
        {
          "name": "stack1"
        },
        {
          "name": "stack2"
        },
        {
          "name": "stack3"
        },
        {
          "name": "stackAta0",
          "writable": true
        },
        {
          "name": "stackAta1",
          "writable": true
        },
        {
          "name": "stackAta2",
          "writable": true
        },
        {
          "name": "stackAta3",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "payout",
      "docs": [
        "Base layer, Magic Action only (post-commit action scheduled by `settle`). Idempotent."
      ],
      "discriminator": [
        149,
        140,
        194,
        236,
        174,
        189,
        6,
        239
      ],
      "accounts": [
        {
          "name": "table"
        },
        {
          "name": "vault",
          "writable": true
        },
        {
          "name": "seat0",
          "writable": true
        },
        {
          "name": "seat1",
          "writable": true
        },
        {
          "name": "seat2",
          "writable": true
        },
        {
          "name": "seat3",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        },
        {
          "name": "sourceProgram",
          "address": "HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ"
        },
        {
          "name": "escrowAuth"
        },
        {
          "name": "escrow",
          "docs": [
            "restricts this instruction to the post-commit action path."
          ],
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "processUndelegation",
      "discriminator": [
        196,
        28,
        41,
        206,
        48,
        37,
        51,
        167
      ],
      "accounts": [
        {
          "name": "baseAccount",
          "writable": true
        },
        {
          "name": "buffer",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101,
                  45,
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "baseAccount"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                181,
                183,
                0,
                225,
                242,
                87,
                58,
                192,
                204,
                6,
                34,
                1,
                52,
                74,
                207,
                151,
                184,
                53,
                6,
                235,
                140,
                229,
                25,
                152,
                204,
                98,
                126,
                24,
                147,
                128,
                167,
                62
              ]
            }
          }
        },
        {
          "name": "payer",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "accountSeeds",
          "type": {
            "vec": "bytes"
          }
        }
      ]
    },
    {
      "name": "setConfig",
      "docs": [
        "Admin (the multisig): change the settings. Running tables keep the terms they started with."
      ],
      "discriminator": [
        108,
        158,
        154,
        175,
        212,
        98,
        52,
        66
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "configArgs"
            }
          }
        }
      ]
    },
    {
      "name": "setPaused",
      "docs": [
        "Admin (the multisig): emergency pause of new tables, joins and starts. Refunds, settlement,",
        "payouts and withdrawals keep working; while paused anyone may cancel a waiting table."
      ],
      "discriminator": [
        91,
        60,
        125,
        192,
        176,
        225,
        166,
        218
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "paused",
          "type": "bool"
        }
      ]
    },
    {
      "name": "settle",
      "docs": [
        "Settle a finished hand. Permissionless (bots and clients call it on `ShowdownReached`):",
        "reads end prices, scores every live hand, reveals all hands, cancels the crank, then",
        "commits + undelegates the table and hands with a post-commit Magic Action that runs",
        "`payout` on the base layer. Remaining accounts: the dealt tokens' feeds in ascending",
        "token-index order (may be empty when only one seat is live).",
        "",
        "Settlement cannot live in `tick`: Hydra forbids the crank PDA in its own scheduled",
        "instruction, so the crank could not be cancelled and would fail every tick after",
        "undelegation."
      ],
      "discriminator": [
        175,
        42,
        185,
        87,
        144,
        131,
        102,
        212
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand0",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [0]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand1",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [1]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand2",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [2]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "hand3",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  97,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              },
              {
                "kind": "account",
                "path": "table.seats [3]",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "permission0",
          "docs": [
            "created (a game voided before `deal`): the ER rejects a missing writable account."
          ],
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "hand0"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permission1",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "hand1"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permission2",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "hand2"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permission3",
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  109,
                  105,
                  115,
                  115,
                  105,
                  111,
                  110,
                  58
                ]
              },
              {
                "kind": "account",
                "path": "hand3"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                136,
                161,
                10,
                196,
                33,
                152,
                1,
                214,
                246,
                106,
                29,
                60,
                6,
                152,
                192,
                102,
                169,
                175,
                212,
                217,
                180,
                252,
                231,
                71,
                151,
                141,
                209,
                5,
                168,
                212,
                103,
                82
              ]
            }
          }
        },
        {
          "name": "permissionProgram",
          "address": "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1"
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "address": "MagicVau1t999999999999999999999999999999999"
        },
        {
          "name": "crank",
          "writable": true,
          "optional": true
        },
        {
          "name": "hydraProgram",
          "address": "eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf"
        },
        {
          "name": "magicFeeVault",
          "docs": [
            "because the intent payer (the table) is delegated"
          ],
          "writable": true
        },
        {
          "name": "vault",
          "docs": [
            "authority"
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "payout",
          "docs": [
            "Token tables only: the delegated `TokenPayout` record that receives the result."
          ],
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  97,
                  121,
                  111,
                  117,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "startGame",
      "docs": [
        "Once every hand is delegated: move to `Dealing` and delegate the table itself.",
        "Permissionless, so a full table can never be stranded on the base layer."
      ],
      "discriminator": [
        249,
        47,
        252,
        172,
        184,
        162,
        245,
        14
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "bufferTable",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                241,
                245,
                105,
                229,
                225,
                235,
                51,
                241,
                70,
                176,
                151,
                248,
                117,
                29,
                219,
                193,
                202,
                137,
                125,
                35,
                24,
                78,
                140,
                136,
                247,
                53,
                181,
                78,
                124,
                234,
                39,
                173
              ]
            }
          }
        },
        {
          "name": "delegationRecordTable",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataTable",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "arg",
                "path": "tableId"
              }
            ]
          }
        },
        {
          "name": "hand0"
        },
        {
          "name": "hand1"
        },
        {
          "name": "hand2"
        },
        {
          "name": "hand3"
        },
        {
          "name": "ownerProgram",
          "address": "HHWJR3BN8EHdDfPtbGg3SQjxtrWHnqBAfBArMegkiRCQ"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "tableId",
          "type": "u64"
        }
      ]
    },
    {
      "name": "submitLeaderboard",
      "docs": [
        "Base layer, permissionless: record a winner's net profit on the SOAR leaderboard. The",
        "winner must have a SOAR player profile registered for it; each (table, seat) counts once."
      ],
      "discriminator": [
        106,
        214,
        152,
        244,
        46,
        76,
        148,
        251
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "table"
        },
        {
          "name": "receipt",
          "writable": true
        },
        {
          "name": "soarAuth",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  111,
                  97,
                  114,
                  45,
                  97,
                  117,
                  116,
                  104
                ]
              }
            ]
          }
        },
        {
          "name": "soarPlayer"
        },
        {
          "name": "soarGame",
          "address": "FXA2JiRszNQL3QuS86LH5hmaCQAnnoCxhvQrjtBp4xao"
        },
        {
          "name": "soarLeaderboard",
          "address": "DFwvCmjhWsD5LDGnsynnTpqYsp2TSrU6SQGUNtsn1d98"
        },
        {
          "name": "soarPlayerScores",
          "writable": true
        },
        {
          "name": "soarTopEntries",
          "writable": true,
          "address": "A9k4s21TAneZhmYjCmisaLwPyhNUWtEbFZopXAq8m1DB"
        },
        {
          "name": "soarProgram",
          "address": "SoarNNzwQHMwcfdkdLc6kvbkoMSxcHy89gTHrjhJYkk"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "seat",
          "type": "u8"
        }
      ]
    },
    {
      "name": "tick",
      "docs": [
        "Hydra crank only. If the seat to act ran out of time, check for it when free, else fold.",
        "Ends the market run when the hand's minimum length has passed."
      ],
      "discriminator": [
        92,
        79,
        44,
        8,
        101,
        80,
        63,
        15
      ],
      "accounts": [
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "table.table_id",
                "account": "table"
              }
            ]
          }
        },
        {
          "name": "instructionsSysvar",
          "address": "Sysvar1nstructions1111111111111111111111111"
        }
      ],
      "args": []
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "hand",
      "discriminator": [
        51,
        56,
        101,
        152,
        196,
        199,
        104,
        242
      ]
    },
    {
      "name": "scoreReceipt",
      "discriminator": [
        86,
        32,
        119,
        197,
        10,
        174,
        67,
        24
      ]
    },
    {
      "name": "table",
      "discriminator": [
        34,
        100,
        138,
        97,
        236,
        129,
        230,
        112
      ]
    },
    {
      "name": "tokenPayout",
      "discriminator": [
        13,
        248,
        89,
        122,
        143,
        58,
        179,
        105
      ]
    }
  ],
  "events": [
    {
      "name": "actionTaken",
      "discriminator": [
        128,
        186,
        77,
        12,
        99,
        195,
        48,
        60
      ]
    },
    {
      "name": "bettingOpened",
      "discriminator": [
        49,
        81,
        48,
        194,
        45,
        153,
        35,
        10
      ]
    },
    {
      "name": "chipsSettled",
      "discriminator": [
        48,
        176,
        132,
        207,
        205,
        33,
        246,
        82
      ]
    },
    {
      "name": "configUpdated",
      "discriminator": [
        40,
        241,
        230,
        122,
        11,
        19,
        198,
        194
      ]
    },
    {
      "name": "dealRequested",
      "discriminator": [
        190,
        73,
        45,
        242,
        224,
        133,
        163,
        149
      ]
    },
    {
      "name": "dealt",
      "discriminator": [
        92,
        131,
        196,
        133,
        190,
        108,
        28,
        47
      ]
    },
    {
      "name": "gameStarted",
      "discriminator": [
        222,
        247,
        78,
        255,
        61,
        184,
        156,
        41
      ]
    },
    {
      "name": "joined",
      "discriminator": [
        16,
        20,
        44,
        48,
        132,
        189,
        68,
        98
      ]
    },
    {
      "name": "leaderboardScore",
      "discriminator": [
        131,
        156,
        108,
        137,
        127,
        64,
        35,
        63
      ]
    },
    {
      "name": "marketRunStarted",
      "discriminator": [
        105,
        50,
        19,
        252,
        118,
        160,
        230,
        82
      ]
    },
    {
      "name": "paid",
      "discriminator": [
        240,
        193,
        17,
        238,
        238,
        210,
        129,
        235
      ]
    },
    {
      "name": "roundAdvanced",
      "discriminator": [
        215,
        177,
        143,
        241,
        202,
        145,
        181,
        213
      ]
    },
    {
      "name": "settled",
      "discriminator": [
        232,
        210,
        40,
        17,
        142,
        124,
        145,
        238
      ]
    },
    {
      "name": "showdownReached",
      "discriminator": [
        125,
        214,
        155,
        155,
        212,
        9,
        16,
        62
      ]
    },
    {
      "name": "tableCancelled",
      "discriminator": [
        183,
        146,
        31,
        248,
        2,
        214,
        160,
        202
      ]
    },
    {
      "name": "tableCreated",
      "discriminator": [
        164,
        233,
        12,
        97,
        250,
        213,
        187,
        147
      ]
    },
    {
      "name": "usdcClaimed",
      "discriminator": [
        213,
        24,
        255,
        203,
        163,
        162,
        154,
        137
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "badBuyIn",
      "msg": "Buy-in out of range"
    },
    {
      "code": 6001,
      "name": "wrongPhase",
      "msg": "Table is not in the required phase"
    },
    {
      "code": 6002,
      "name": "tableFull",
      "msg": "Table is full"
    },
    {
      "code": 6003,
      "name": "tableNotFull",
      "msg": "Table is not full"
    },
    {
      "code": 6004,
      "name": "alreadySeated",
      "msg": "Player already seated"
    },
    {
      "code": 6005,
      "name": "notSeated",
      "msg": "Signer is not seated at this table"
    },
    {
      "code": 6006,
      "name": "badSeat",
      "msg": "Seat index out of range"
    },
    {
      "code": 6007,
      "name": "badAccount",
      "msg": "Account does not match the expected PDA"
    },
    {
      "code": 6008,
      "name": "handNotDelegated",
      "msg": "Hand is not delegated yet"
    },
    {
      "code": 6009,
      "name": "cancelTooEarly",
      "msg": "Only the host can cancel before the timeout"
    },
    {
      "code": 6010,
      "name": "badRefundAccounts",
      "msg": "Refund account list does not match the seats"
    },
    {
      "code": 6011,
      "name": "vrfPending",
      "msg": "A VRF request is already pending"
    },
    {
      "code": 6012,
      "name": "staleVrfCallback",
      "msg": "VRF callback does not match the pending request"
    },
    {
      "code": 6013,
      "name": "alreadyDealt",
      "msg": "Cards were already dealt"
    },
    {
      "code": 6014,
      "name": "notDealt",
      "msg": "Cards are not dealt yet"
    },
    {
      "code": 6015,
      "name": "badFeed",
      "msg": "Oracle feed account is invalid"
    },
    {
      "code": 6016,
      "name": "stalePrice",
      "msg": "Oracle price is stale"
    },
    {
      "code": 6017,
      "name": "badPrice",
      "msg": "Oracle price is not positive"
    },
    {
      "code": 6018,
      "name": "badFeedList",
      "msg": "Feed accounts do not match the dealt tokens"
    },
    {
      "code": 6019,
      "name": "illegalAction",
      "msg": "Action not allowed now"
    },
    {
      "code": 6020,
      "name": "notYourTurn",
      "msg": "It is not this player's turn"
    },
    {
      "code": 6021,
      "name": "badCrank",
      "msg": "Wrong Hydra crank account"
    },
    {
      "code": 6022,
      "name": "badFeeVault",
      "msg": "Wrong magic fee vault for this table's validator"
    },
    {
      "code": 6023,
      "name": "missingValidator",
      "msg": "Validator account required"
    },
    {
      "code": 6024,
      "name": "notTimedOut",
      "msg": "Turn has not timed out"
    },
    {
      "code": 6025,
      "name": "notSettled",
      "msg": "Table is not settled"
    },
    {
      "code": 6026,
      "name": "badPayoutAccounts",
      "msg": "Payout accounts do not match the table"
    },
    {
      "code": 6027,
      "name": "vaultShort",
      "msg": "Vault balance does not cover the payouts"
    },
    {
      "code": 6028,
      "name": "overflow",
      "msg": "Arithmetic overflow"
    },
    {
      "code": 6029,
      "name": "badMarketSecs",
      "msg": "Minimum hand length must be at most 30 minutes"
    },
    {
      "code": 6030,
      "name": "marketRunning",
      "msg": "The market is still running: showdown is not due yet"
    },
    {
      "code": 6031,
      "name": "noWinToRecord",
      "msg": "This seat did not win anything to record"
    },
    {
      "code": 6032,
      "name": "wrongTableKind",
      "msg": "This instruction is for another kind of table (SOL, token or demo)"
    },
    {
      "code": 6033,
      "name": "badTokenAccounts",
      "msg": "Token accounts missing or wrong"
    },
    {
      "code": 6034,
      "name": "tokensNotDelegated",
      "msg": "The token escrow is not delegated to the table's validator"
    },
    {
      "code": 6035,
      "name": "tokensAlreadyPaid",
      "msg": "This table's tokens were already paid"
    },
    {
      "code": 6036,
      "name": "paused",
      "msg": "New games are paused"
    },
    {
      "code": 6037,
      "name": "notAdmin",
      "msg": "Only the config admin may do this"
    },
    {
      "code": 6038,
      "name": "notUpgradeAuthority",
      "msg": "Only the program's upgrade authority may create the config"
    },
    {
      "code": 6039,
      "name": "badConfig",
      "msg": "Config values out of range"
    },
    {
      "code": 6040,
      "name": "wrongValidator",
      "msg": "Tables must use the validator set in the config"
    },
    {
      "code": 6041,
      "name": "wrongMint",
      "msg": "This mint is not the configured table token"
    },
    {
      "code": 6042,
      "name": "voidTooEarly",
      "msg": "The game can't be voided yet"
    },
    {
      "code": 6043,
      "name": "chipsNotReady",
      "msg": "Not every CHIP stack is in eSPL on the table's validator yet"
    },
    {
      "code": 6044,
      "name": "chipsGriefed",
      "msg": "An eSPL account of this table was created or delegated by someone else; cancel the table"
    },
    {
      "code": 6045,
      "name": "notPaid",
      "msg": "The CHIP payout has not reached the base layer yet"
    },
    {
      "code": 6046,
      "name": "alreadyClaimed",
      "msg": "Already claimed"
    },
    {
      "code": 6047,
      "name": "solTablesDisabled",
      "msg": "Plain SOL tables are a devnet test mode and are disabled in the mainnet build; use a USDC table"
    }
  ],
  "types": [
    {
      "name": "action",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "check"
          },
          {
            "name": "bet"
          },
          {
            "name": "call"
          },
          {
            "name": "raise"
          },
          {
            "name": "fold"
          }
        ]
      }
    },
    {
      "name": "actionTaken",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "action",
            "type": {
              "defined": {
                "name": "action"
              }
            }
          },
          {
            "name": "timeout",
            "docs": [
              "True when the crank applied it because the turn timed out."
            ],
            "type": "bool"
          },
          {
            "name": "pot",
            "type": "u64"
          },
          {
            "name": "currentBet",
            "type": "u64"
          },
          {
            "name": "toAct",
            "type": "u8"
          },
          {
            "name": "turnDeadlineSlot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "bettingOpened",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "startPrices",
            "type": {
              "array": [
                "i64",
                16
              ]
            }
          },
          {
            "name": "pot",
            "type": "u64"
          },
          {
            "name": "toAct",
            "type": "u8"
          },
          {
            "name": "turnDeadlineSlot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "chipsSettled",
      "docs": [
        "A token table's CHIP was settled on the ER and the USDC each seat may claim was fixed."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "chips",
            "docs": [
              "CHIP base units in each seat's stack after the pot was paid out."
            ],
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          },
          {
            "name": "amounts",
            "docs": [
              "USDC base units each seat may claim with `claim_usdc`."
            ],
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          },
          {
            "name": "rake",
            "docs": [
              "USDC commission the treasury may claim (seat index 4)."
            ],
            "type": "u64"
          },
          {
            "name": "voided",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "tokenMint",
            "type": "pubkey"
          },
          {
            "name": "minTokenBuyIn",
            "type": "u64"
          },
          {
            "name": "maxTokenBuyIn",
            "type": "u64"
          },
          {
            "name": "rakeBps",
            "type": "u16"
          },
          {
            "name": "rakeCap",
            "type": "u64"
          },
          {
            "name": "treasury",
            "type": "pubkey"
          },
          {
            "name": "validator",
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "chipMint",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "configArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "tokenMint",
            "type": "pubkey"
          },
          {
            "name": "minTokenBuyIn",
            "type": "u64"
          },
          {
            "name": "maxTokenBuyIn",
            "type": "u64"
          },
          {
            "name": "rakeBps",
            "type": "u16"
          },
          {
            "name": "rakeCap",
            "type": "u64"
          },
          {
            "name": "treasury",
            "type": "pubkey"
          },
          {
            "name": "validator",
            "type": "pubkey"
          },
          {
            "name": "chipMint",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "configUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "tokenMint",
            "type": "pubkey"
          },
          {
            "name": "rakeBps",
            "type": "u16"
          },
          {
            "name": "rakeCap",
            "type": "u64"
          },
          {
            "name": "treasury",
            "type": "pubkey"
          },
          {
            "name": "validator",
            "type": "pubkey"
          },
          {
            "name": "chipMint",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "dealRequested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "dealt",
      "docs": [
        "Emitted by the VRF callback. Carries no hand data — only which tokens are in play."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "dealtMask",
            "type": "u32"
          }
        ]
      }
    },
    {
      "name": "gameStarted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "hand",
      "docs": [
        "One per seated player. Private to its owner on the TEE until showdown."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "tokens",
            "docs": [
              "Indexes into `TOKENS`."
            ],
            "type": {
              "array": [
                "u8",
                3
              ]
            }
          },
          {
            "name": "dealt",
            "type": "bool"
          },
          {
            "name": "revealed",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "joined",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "leaderboardScore",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "type": "u8"
          },
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "score",
            "docs": [
              "Net profit in lamports, as submitted to SOAR."
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "marketRunStarted",
      "docs": [
        "Betting is over; the market keeps moving until `showdown_at` (unix seconds, ER clock)."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "showdownAt",
            "type": "i64"
          },
          {
            "name": "pot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "paid",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "amounts",
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          },
          {
            "name": "viaAction",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "phase",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "waiting"
          },
          {
            "name": "dealing"
          },
          {
            "name": "betting"
          },
          {
            "name": "showdown"
          },
          {
            "name": "settled"
          },
          {
            "name": "cancelled"
          },
          {
            "name": "marketRun"
          }
        ]
      }
    },
    {
      "name": "roundAdvanced",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "bettingRound",
            "type": "u8"
          },
          {
            "name": "toAct",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "scoreReceipt",
      "docs": [
        "Marks a (table, seat) result as submitted, so each win is recorded once."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "score",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "sessionTokenV2",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "targetProgram",
            "type": "pubkey"
          },
          {
            "name": "sessionSigner",
            "type": "pubkey"
          },
          {
            "name": "feePayer",
            "type": "pubkey"
          },
          {
            "name": "validUntil",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "settled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "endPrices",
            "type": {
              "array": [
                "i64",
                16
              ]
            }
          },
          {
            "name": "hands",
            "type": {
              "array": [
                {
                  "array": [
                    "u8",
                    3
                  ]
                },
                4
              ]
            }
          },
          {
            "name": "scores",
            "type": {
              "array": [
                "i64",
                4
              ]
            }
          },
          {
            "name": "winners",
            "type": "u8"
          },
          {
            "name": "pot",
            "type": "u64"
          },
          {
            "name": "voided",
            "docs": [
              "The game timed out and every seat was refunded its buy-in."
            ],
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "showdownReached",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "pot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "table",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "tableId",
            "type": "u64"
          },
          {
            "name": "host",
            "type": "pubkey"
          },
          {
            "name": "buyIn",
            "type": "u64"
          },
          {
            "name": "unit",
            "docs": [
              "Betting unit in lamports (buy_in / BUY_IN_UNITS)."
            ],
            "type": "u64"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "seats",
            "type": {
              "array": [
                "pubkey",
                4
              ]
            }
          },
          {
            "name": "seatCount",
            "type": "u8"
          },
          {
            "name": "phase",
            "type": {
              "defined": {
                "name": "phase"
              }
            }
          },
          {
            "name": "vrfNonce",
            "docs": [
              "Bumped on every VRF request; the callback must echo it."
            ],
            "type": "u8"
          },
          {
            "name": "vrfPending",
            "type": "bool"
          },
          {
            "name": "vrfRequestSlot",
            "type": "u64"
          },
          {
            "name": "dealt",
            "docs": [
              "Set by the VRF callback once hands are written."
            ],
            "type": "bool"
          },
          {
            "name": "dealtMask",
            "docs": [
              "Bit i set ⇔ TOKENS[i] is in someone's hand. Public by design (the UI marks \"someone holds",
              "this\"); it reveals *which* tokens are in play, never *who* holds them."
            ],
            "type": "u32"
          },
          {
            "name": "startPrices",
            "type": {
              "array": [
                "i64",
                16
              ]
            }
          },
          {
            "name": "startExpos",
            "type": {
              "array": [
                "i32",
                16
              ]
            }
          },
          {
            "name": "startSlot",
            "type": "u64"
          },
          {
            "name": "bettingRound",
            "type": "u8"
          },
          {
            "name": "dealer",
            "type": "u8"
          },
          {
            "name": "pot",
            "type": "u64"
          },
          {
            "name": "currentBet",
            "type": "u64"
          },
          {
            "name": "raises",
            "type": "u8"
          },
          {
            "name": "roundContrib",
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          },
          {
            "name": "totalContrib",
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          },
          {
            "name": "folded",
            "docs": [
              "Bit s set ⇔ seat s folded."
            ],
            "type": "u8"
          },
          {
            "name": "acted",
            "docs": [
              "Bit s set ⇔ seat s has acted since the last bet/raise in this round."
            ],
            "type": "u8"
          },
          {
            "name": "toAct",
            "type": "u8"
          },
          {
            "name": "lastAggressor",
            "type": "u8"
          },
          {
            "name": "turnDeadlineSlot",
            "type": "u64"
          },
          {
            "name": "actionCount",
            "type": "u32"
          },
          {
            "name": "endPrices",
            "type": {
              "array": [
                "i64",
                16
              ]
            }
          },
          {
            "name": "scores",
            "type": {
              "array": [
                "i64",
                4
              ]
            }
          },
          {
            "name": "winners",
            "docs": [
              "Bit s set ⇔ seat s shares the pot."
            ],
            "type": "u8"
          },
          {
            "name": "crank",
            "type": "pubkey"
          },
          {
            "name": "ticks",
            "type": "u64"
          },
          {
            "name": "validator",
            "docs": [
              "ER validator the table and hands are delegated to (selects the magic fee vault)."
            ],
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          },
          {
            "name": "marketSecs",
            "docs": [
              "Minimum hand length in seconds, counted from `open_betting` (chosen by the host)."
            ],
            "type": "u32"
          },
          {
            "name": "showdownAt",
            "docs": [
              "Unix time (ER clock) before which the hand cannot reach showdown with ≥2 seats live."
            ],
            "type": "i64"
          },
          {
            "name": "tokenMint",
            "docs": [
              "What the table is played for: `Pubkey::default()` = devnet SOL, `escrow::DEMO_CREDITS`",
              "= virtual demo credits (nothing is escrowed), anything else = the SPL mint of a token",
              "table (USDC, see `escrow.rs`). Appended fields: tables from older versions don't decode."
            ],
            "type": "pubkey"
          },
          {
            "name": "startedAt",
            "docs": [
              "Unix time of `start_game` (0 before). Starts the `VOID_AFTER_SECS` clock."
            ],
            "type": "i64"
          },
          {
            "name": "voided",
            "docs": [
              "Set by `settle` when the game was voided and every seat refunded in full."
            ],
            "type": "bool"
          },
          {
            "name": "chipMint",
            "docs": [
              "Token tables: the CHIP mint, and CHIP base units per betting unit (1 CHIP)."
            ],
            "type": "pubkey"
          },
          {
            "name": "chipUnit",
            "type": "u64"
          },
          {
            "name": "chipsIn",
            "docs": [
              "Token tables: CHIP base units each seat has moved from its stack into the pot so far.",
              "`act` moves the acting seat's contribution; `pay_chips` catches up antes and timeouts."
            ],
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          }
        ]
      }
    },
    {
      "name": "tableCancelled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "tableCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "tableId",
            "type": "u64"
          },
          {
            "name": "host",
            "type": "pubkey"
          },
          {
            "name": "buyIn",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "tokenPayout",
      "docs": [
        "A token table's accounts and result. Created with the table (commission terms copied from",
        "`Config`), delegated with the CHIP, written by `settle` and `pay_chips` on the ER, committed",
        "back to base, where `claim_usdc` pays from it."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "docs": [
              "USDC."
            ],
            "type": "pubkey"
          },
          {
            "name": "chipMint",
            "type": "pubkey"
          },
          {
            "name": "seats",
            "type": {
              "array": [
                "pubkey",
                4
              ]
            }
          },
          {
            "name": "buyIn",
            "type": "u64"
          },
          {
            "name": "unit",
            "docs": [
              "USDC base units per betting unit, and CHIP base units per betting unit."
            ],
            "type": "u64"
          },
          {
            "name": "chipUnit",
            "type": "u64"
          },
          {
            "name": "rakeBps",
            "type": "u16"
          },
          {
            "name": "rakeCap",
            "type": "u64"
          },
          {
            "name": "treasury",
            "type": "pubkey"
          },
          {
            "name": "chipsReady",
            "docs": [
              "Bits 0–3: that seat's stack is in eSPL on the validator; bit 4: the pot."
            ],
            "type": "u8"
          },
          {
            "name": "settled",
            "type": "bool"
          },
          {
            "name": "voided",
            "type": "bool"
          },
          {
            "name": "pot",
            "docs": [
              "USDC base units, as on the table (not zeroed by a void)."
            ],
            "type": "u64"
          },
          {
            "name": "totalContrib",
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          },
          {
            "name": "winners",
            "type": "u8"
          },
          {
            "name": "chipsIn",
            "docs": [
              "CHIP base units the seats had moved into the pot when the hand ended."
            ],
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          },
          {
            "name": "paid",
            "type": "bool"
          },
          {
            "name": "chips",
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          },
          {
            "name": "amounts",
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          },
          {
            "name": "rake",
            "type": "u64"
          },
          {
            "name": "claimed",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "usdcClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "seat",
            "docs": [
              "0–3 a seat, 4 the treasury."
            ],
            "type": "u8"
          },
          {
            "name": "to",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    }
  ]
};
