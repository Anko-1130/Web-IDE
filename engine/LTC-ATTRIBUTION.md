# LTC lookup-table attribution

The fitted 64×64 GGX LTC matrix and amplitude tables in `ltc-tables.js` are derived from:

- Repository: https://github.com/selfshadow/ltc_code
- Data file: `fit/results/ltc.js`
- Source blob: `90c2ae903e5e460c03f28bc14d0391dba9578e71`
- Paper: *Real-Time Polygonal-Light Shading with Linearly Transformed Cosines*
- Authors: Eric Heitz, Jonathan Dupuy, Stephen Hill and David Neubelt
- ACM Transactions on Graphics (Proceedings of ACM SIGGRAPH 2016), 35(4), 2016
- Project page: https://eheitzresearch.wordpress.com/415-2/

The source tables contain two 64×64 RGBA float32 datasets. This project converts their values to IEEE-754 binary16 for `rgba16float` GPU textures.

## Retained redistribution terms

Copyright (c) 2017, Eric Heitz, Jonathan Dupuy, Stephen Hill and David Neubelt.
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. If you use (or adapt) the source code in your own work, please include a reference to the paper listed above.
2. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
3. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
