<template>
    <div class="game" :class="{ 'color-blind': preferences.colorBlind }">
        <div class="statusBar">
            <strong>CONTAINER</strong><span>{{ getStatusMessage() }}</span>
        </div>
        <div v-if="containerActions" class="container-actions" aria-label="Selected container">
            <div class="container-action-title">
                <span v-html="colorBadge(containerActions.colour)"></span>
                <span>{{ containerActions.title }}</span>
                <button class="selection-close" aria-label="Cancel selection" @click="ui.selected = null">
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg>
                </button>
            </div>
            <div class="container-action-choices">
                <button
                    v-for="action in containerActions.choices"
                    :key="action.label"
                    @click="placeSelectedContainer(action.data)"
                >
                    {{ action.label }}
                </button>
            </div>
        </div>
        <div v-if="G" class="mobile-board-navigation" aria-label="Board view">
            <button
                class="player-board-tab"
                v-for="(p, i) in G.players"
                :key="i"
                :style="{ '--player-colour': playerColors[i] }"
                :aria-pressed="mobilePlayer === i"
                :title="p.name"
                @click="viewPlayerBoard(i)"
            >
                <img
                    v-if="supporterBadge(i)"
                    :src="supporterBadge(i).url"
                    :alt="supporterBadge(i).label"
                    :title="supporterBadge(i).label"
                    width="14"
                    height="14"
                />
                <span class="player-board-marker" aria-hidden="true">{{
                    preferences.colorBlind ? ownerSymbol(i) : ''
                }}</span
                ><span class="player-board-name" :data-bgs-player="i">{{ i === player ? 'You' : p.name }}</span>
            </button>
            <button v-if="G.options.offshoreIsland" @click="viewBank()">Bank</button>
            <button v-if="bankCashOffer" @click="viewBank(true)">Bid ({{ offshoreContainers.size }})</button>
        </div>
        <div v-if="!ui.selected && mobileOffers.length" class="mobile-trade" aria-label="Containers for sale">
            <span>Buy from {{ G.players[mobilePlayer].name }}</span>
            <div class="mobile-trade-choices">
                <button
                    v-for="offer in mobileOffers"
                    :key="offer.id"
                    @click="selectContainer(offer.id)"
                    :aria-label="offer.label"
                >
                    <span v-html="colorBadge(offer.colour)"></span>
                    ${{ offer.price }}
                </button>
            </div>
        </div>
        <div key="board-and-journal" class="board-and-journal">
            <div ref="boardScroll" class="board-scroll" tabindex="0" aria-label="Game board">
                <svg
                    @click="ui.selected = null"
                    @keydown.esc="ui.selected = null"
                    id="scene"
                    data-tutorial="game-board"
                    :viewBox="`0 0 1250 ${G && G.options.offshoreIsland ? 1050 : 650}`"
                    :height="G && G.options.offshoreIsland ? 1050 : 650"
                    :style="{ aspectRatio: G && G.options.offshoreIsland ? '1250 / 1050' : '1250 / 650' }"
                >
                    <defs>
                        <linearGradient id="container-sea" x2="0" y2="1">
                            <stop stop-color="#b9d2d5" />
                            <stop offset="1" stop-color="#dce9e6" />
                        </linearGradient>
                        <pattern id="container-water" width="70" height="36" patternUnits="userSpaceOnUse">
                            <path d="M8 17q9 -4 18 0t18 0" fill="none" stroke="#527f89" stroke-opacity=".12" />
                        </pattern>
                    </defs>
                    <rect width="100%" height="100%" fill="url(#container-sea)" />
                    <rect width="100%" height="100%" fill="url(#container-water)" />
                    <rect width="100%" height="100" x="0" y="0" fill="#c6c6b8" />
                    <rect width="390" height="220" x="860" y="430" fill="#c6c6b8" />

                    <PassButton
                        data-thumbnail-omit
                        data-tutorial="turn"
                        transform="translate(1105, 5)"
                        :enabled="canPass()"
                        @click="pass()"
                    />
                    <!-- BGS's "Undo my move" stands in for the in-turn undo when that has nothing to undo. -->
                    <UndoMoveButton
                        v-if="canUndoMove()"
                        data-thumbnail-omit
                        transform="translate(1105, 36)"
                        :seconds-left="undoCountdown"
                        :pending="undoPending"
                        @click="requestUndo()"
                    />
                    <UndoButton
                        v-else
                        data-thumbnail-omit
                        transform="translate(1105, 36)"
                        :enabled="canUndo()"
                        @click="undo()"
                    />
                    <LogButton data-thumbnail-omit transform="translate(1105, 67)" @click="showLog()" />
                    <SoundButton
                        data-thumbnail-omit
                        transform="translate(1200, 3)"
                        :isOn="preferences.sound"
                        @click="toggleSound()"
                    />
                    <ColorBlindButton
                        data-thumbnail-omit
                        transform="translate(1200, 69)"
                        :isOn="preferences.colorBlind"
                        @click="toggleColorBlind()"
                    />
                    <HelpButton
                        data-thumbnail-omit
                        transform="translate(1200, 36)"
                        :isOn="!preferences.disableHelp"
                        @click="toggleHelp()"
                    />

                    <DropZone
                        transform="translate(5, 5)"
                        :width="600"
                        :height="90"
                        :enabled="true"
                        :accepts="'container'"
                        :data="{ type: 'supply' }"
                        :availableMoves="getCurrentPlayerMoves()"
                    />

                    <template v-if="G">
                        <template v-for="(p, i) in G.players">
                            <PlayerBoard
                                :open-money="preferences.analysis === true"
                                :key="'B' + i"
                                :player="p"
                                :color="playerColors[i]"
                                :transform="`translate(${250 * i}, 100)`"
                                :owner="i"
                                :isCurrentPlayer="isCurrentPlayer(i)"
                                :ended="gameEnded(G)"
                                @pieceDrop="onPieceDrop"
                            />
                            <rect
                                :key="'I' + i"
                                width="390"
                                height="41"
                                x="860"
                                :y="430 + i * 44"
                                fill="none"
                                stroke-width="3"
                                :stroke="playerColors[i]"
                            />
                            <g v-if="preferences.colorBlind" :key="'N' + i" class="player-number" pointer-events="none">
                                <rect
                                    x="865"
                                    :y="434 + i * 44"
                                    width="14"
                                    height="14"
                                    rx="2"
                                    fill="white"
                                    stroke="#203a45"
                                />
                                <text x="872" :y="441 + i * 44" text-anchor="middle" font-size="11" fill="#172d34">
                                    {{ ownerSymbol(i) }}
                                </text>
                            </g>
                        </template>
                    </template>

                    <DropZone
                        :transform="`translate(280, 425)`"
                        :width="400"
                        :height="225"
                        :enabled="true"
                        :accepts="'ship'"
                        :data="{ type: 'openSea' }"
                    />
                    <DropZone
                        :transform="`translate(770, 425)`"
                        :width="480"
                        :height="225"
                        :enabled="true"
                        :accepts="'ship'"
                        :data="{ type: 'islandHarbor' }"
                    />

                    <template v-if="G && G.options.offshoreIsland">
                        <DropZone
                            v-for="berth in 5"
                            :key="'bank-berth-' + berth"
                            class="bank-harbor"
                            :data-berth="berth - 1"
                            :transform="`translate(336 ${684 + (berth - 1) * 42})`"
                            :width="156"
                            :height="38"
                            :enabled="canMove && player === berth - 1"
                            :accepts="'ship'"
                            :data="{ type: 'offshoreBank' }"
                            :available-moves="getCurrentPlayerMoves()"
                        />
                    </template>
                    <g v-if="G && G.options.offshoreIsland">
                        <OffshoreBank
                            :selectedOffer="bankDraft"
                            :selected-return="bankReturnCargo?.container.piece.id"
                            @select-return="selectBankReturn"
                            :draft-cargo="
                                bankCashOffer ? bankBidCargo.filter((c) => offshoreContainers.has(c.id)) : null
                            "
                            :valid-draft="validContainerBid"
                            @confirm-draft="confirmBankContainers"
                            @cancel-draft="resetBankDraft"
                            @remove-draft="toggleBankContainer"
                            :state="G"
                            :player="player"
                            :player-colors="playerColors"
                            :available-moves="canMove ? G.players[player].availableMoves : {}"
                            @move="sendBankMove"
                            @choose-offer="chooseBankOffer"
                        />
                    </g>
                    <Ship
                        v-for="ship in ships"
                        :key="ship.id"
                        :pieceId="ship.id"
                        :targetState="{ x: ship.x, y: ship.y, rotate: ship.rotate }"
                        :canDrag="canDragShip(ship)"
                        :containers="ship.containers"
                        :owner="ship.owner"
                        :ownerName="G.players[ship.owner].name"
                        :position="ship.position"
                        :color="playerColors[ship.owner]"
                    />

                    <template v-for="container in containers">
                        <Container
                            v-if="!bankCashOffer || !offshoreContainers.has(container.id)"
                            ref="containerPieces"
                            :key="container.id"
                            :pieceId="container.id"
                            :targetState="{
                                x: container.x,
                                y: container.y,
                                rotate: container.rotate,
                            }"
                            :canDrag="canDragContainer(container)"
                            :bidEligible="bankContainerHighlights.includes(container.id)"
                            :bidSelected="offshoreContainers.has(container.id)"
                            @bid-select="toggleBankContainer(container.id)"
                            :color="container.color"
                            :owner="container.owner"
                            :state="container.state"
                        />
                    </template>

                    <template v-for="factory in factories">
                        <Factory
                            :key="factory.id"
                            :pieceId="factory.id"
                            :targetState="{ x: factory.x, y: factory.y }"
                            :color="factory.color"
                            :canDrag="canDragFactory(factory)"
                        />
                    </template>

                    <template v-for="warehouse in warehouses">
                        <Warehouse
                            :key="warehouse.id"
                            :pieceId="warehouse.id"
                            :targetState="{ x: warehouse.x, y: warehouse.y }"
                            :canDrag="canDragWarehouse(warehouse)"
                        />
                    </template>

                    <DropZone
                        :transform="`translate(1045, 5)`"
                        :width="50"
                        :height="90"
                        :enabled="true"
                        :accepts="'loan'"
                        :data="{ type: 'payLoan' }"
                    />

                    <template v-for="loanCard in loanCards">
                        <LoanCard
                            :key="loanCard.id"
                            :targetState="{ x: loanCard.x, y: loanCard.y }"
                            :owner="loanCard.owner"
                            :player="player"
                            :canDrag="canDragLoan(loanCard)"
                            @fastClick="loan($event)"
                        />
                    </template>

                    <g v-if="ownIslandValue !== undefined" class="island-value" transform="translate(860, 410)">
                        <title>
                            Island score if the game ended now, including the discarded colour and full-set bonus.
                        </title>
                        <text x="0" y="0">Your island: ${{ ownIslandValue }}</text>
                    </g>

                    <template v-if="G && player != undefined && G.players[player].pointCard">
                        <text x="20" y="440">Money: ${{ G.players[player].money }}</text>
                        <PointCard :pointCard="G.players[player].pointCard" transform="translate(20, 460)" />
                    </template>

                    <template v-if="isCurrentPlayer(player)">
                        <template v-if="player == G.auctioningPlayer">
                            <template v-for="(bidder, i) in G.highestBidders">
                                <rect
                                    v-if="!preferences.disableHelp"
                                    :key="'R' + bidder"
                                    x="139"
                                    :y="449 + 40 * i"
                                    width="132"
                                    height="32"
                                    fill="none"
                                    stroke="blue"
                                    stroke-width="2px"
                                    rx="2px"
                                />
                                <Button
                                    :key="bidder"
                                    :transform="`translate(140, ${450 + 40 * i})`"
                                    :width="130"
                                    :text="'Accept ' + getName(bidder)"
                                    :tooltip="`Accept ${getName(bidder)}: receive $${
                                        2 * (G.players[bidder].bid + G.players[bidder].additionalBid)
                                    } ($${
                                        G.players[bidder].bid + G.players[bidder].additionalBid
                                    } bid + matching bank subsidy)`"
                                    @click="accept(bidder)"
                                />
                            </template>
                            <rect
                                v-if="!preferences.disableHelp"
                                x="139"
                                :y="449 + 40 * G.highestBidders.length"
                                width="132"
                                height="32"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />
                            <Button
                                :transform="`translate(140, ${450 + 40 * G.highestBidders.length})`"
                                :width="130"
                                :text="`Keep for $${highestOffer}`"
                                :tooltip="`Decline all bids: pay $${highestOffer} to the bank and keep the cargo. No subsidy.`"
                                :enabled="canDecline()"
                                @click="decline()"
                            />
                        </template>
                        <template v-if="G.phase == 'bid' && (G.currentPlayers.includes(player) || changingBid)">
                            <rect
                                v-if="!preferences.disableHelp"
                                x="135"
                                y="425"
                                width="140"
                                height="220"
                                stroke="blue"
                                fill="transparent"
                                stroke-width="2px"
                                rx="2px"
                            />
                            <Calculator
                                :key="`${changingBid ? editingBid : 'new-bid'}:${draftsVersion}`"
                                :initialValue="changingBid ? submittedBid : undefined"
                                data-tutorial="bid"
                                transform="translate(140, 430)"
                                @bid="bid($event)"
                            />
                            <Button
                                v-if="changingBid"
                                transform="translate(140, 650)"
                                :width="130"
                                text="Cancel"
                                icon="cancel"
                                @click="editingBid = null"
                            />
                        </template>
                    </template>

                    <g
                        v-if="bankDraft && bankDraft.type === 'containers' && canMove"
                        class="bank-draft"
                        transform="translate(520 680)"
                        role="group"
                        :aria-label="bankDraft.type === 'cash' ? 'Offer cargo' : 'Offer cash'"
                    >
                        <rect
                            v-if="!preferences.disableHelp"
                            x="-5"
                            y="-5"
                            width="140"
                            height="220"
                            fill="transparent"
                            stroke="blue"
                            stroke-width="2"
                            rx="2"
                        />
                        <Calculator
                            v-if="bankDraft.type === 'containers'"
                            :key="bankDraft.lot + ':' + draftsVersion"
                            ref="bankCalculator"
                            tabindex="0"
                            role="group"
                            aria-label="Cash offer: type digits, Backspace to delete, Enter to bid"
                            @keydown.native="bankCalculatorKey"
                            data-tutorial="bank-bid"
                            @bid="bankBid"
                        />
                        <text v-if="bankBidError" x="0" y="232" font-size="11" fill="#9b2424" role="alert">
                            Invalid offer
                        </text>
                    </g>

                    <Button
                        v-if="revisableBid && !changingBid"
                        transform="translate(140, 430)"
                        :width="130"
                        text="Change bid"
                        icon="edit"
                        @click="editingBid = revisableBid"
                    />
                    <template v-if="G && gameEnded(G)">
                        <Button
                            :transform="`translate(140, 580)`"
                            :width="130"
                            :text="'Final Score'"
                            @click="endScoreVisible = true"
                        />
                    </template>

                    <g v-if="bankReturnCargo" class="bank-return-destinations">
                        <rect
                            v-for="price in bankReturnPrices"
                            :key="price"
                            class="bank-return-destination"
                            :data-price="price"
                            :data-district="bankReturnCargo.district"
                            :x="player * 250 + 8 + (price - (bankReturnCargo.district === 'factory' ? 1 : 2)) * 48"
                            :y="bankReturnCargo.district === 'factory' ? 160 : 250"
                            width="40"
                            height="40"
                            fill="#1b6c8722"
                            stroke="blue"
                            stroke-width="2"
                            role="button"
                            tabindex="0"
                            :aria-label="'Return to ' + bankReturnCargo.district + ' store at $' + price"
                            @click.stop="returnBankContainer(price)"
                            @keydown.enter.prevent.stop="returnBankContainer(price)"
                            @keydown.space.prevent.stop="returnBankContainer(price)"
                        >
                            <title>{{ 'Return to ' + bankReturnCargo.district + ' store at $' + price }}</title>
                        </rect>
                    </g>

                    <rect
                        v-for="zone in bankBidZones"
                        :key="'bank-bid-' + zone.district"
                        class="bank-bid-storage-zone"
                        :data-district="zone.district"
                        :data-owner="player"
                        :x="6 + player * 250"
                        :y="zone.y"
                        :width="zone.width"
                        height="44"
                        fill="none"
                        stroke="blue"
                        stroke-width="2px"
                        rx="2px"
                        pointer-events="none"
                    />

                    <template v-if="!preferences.disableHelp && !bankCashOffer">
                        <template v-if="ui.dragged == null && ui.selected == null">
                            <rect
                                v-if="canBuyFactory('orange')"
                                x="8"
                                y="8"
                                width="114"
                                height="24"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />
                            <rect
                                v-if="canBuyFactory('brown')"
                                x="128"
                                y="8"
                                width="114"
                                height="24"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />
                            <rect
                                v-if="canBuyFactory('white')"
                                x="248"
                                y="8"
                                width="114"
                                height="24"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />
                            <rect
                                v-if="canBuyFactory('darkslategray')"
                                x="368"
                                y="8"
                                width="114"
                                height="24"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />
                            <rect
                                v-if="canBuyFactory('tan')"
                                x="488"
                                y="8"
                                width="114"
                                height="24"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />

                            <rect
                                v-if="canBuyWarehouse()"
                                x="615"
                                y="10"
                                width="424"
                                height="72"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />

                            <rect
                                v-if="canProduce('orange')"
                                x="6"
                                y="36"
                                width="116"
                                height="54"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />
                            <rect
                                v-if="canProduce('brown')"
                                x="126"
                                y="36"
                                width="116"
                                height="54"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />
                            <rect
                                v-if="canProduce('white')"
                                x="246"
                                y="36"
                                width="116"
                                height="54"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />
                            <rect
                                v-if="canProduce('darkslategray')"
                                x="366"
                                y="36"
                                width="116"
                                height="54"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />
                            <rect
                                v-if="canProduce('tan')"
                                x="486"
                                y="36"
                                width="116"
                                height="54"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />

                            <rect
                                v-if="canGetLoan()"
                                x="1045"
                                y="5"
                                width="50"
                                height="90"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />

                            <rect
                                v-if="canPass()"
                                x="1104"
                                y="4"
                                width="82"
                                height="28"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />

                            <rect
                                v-if="canUndo()"
                                x="1104"
                                y="35"
                                width="82"
                                height="28"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />

                            <rect
                                v-if="canPayLoan()"
                                :x="200 + player * 250"
                                y="123"
                                width="47"
                                height="77"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />

                            <g v-if="canSail()">
                                <rect
                                    v-if="!ships[player].rotate"
                                    :x="ships[player].x - 5"
                                    :y="ships[player].y - 5"
                                    width="40"
                                    height="90"
                                    fill="none"
                                    stroke="blue"
                                    stroke-width="2px"
                                    rx="2px"
                                />
                                <rect
                                    v-else
                                    :x="ships[player].x - 30"
                                    :y="ships[player].y + 20"
                                    width="90"
                                    height="40"
                                    fill="none"
                                    stroke="blue"
                                    stroke-width="2px"
                                    rx="2px"
                                />
                            </g>

                            <rect
                                v-if="canArrangeFactory()"
                                :x="6 + player * 250"
                                y="158"
                                width="188"
                                height="44"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />

                            <rect
                                v-if="canArrangeWarehouse()"
                                :x="6 + player * 250"
                                y="248"
                                width="236"
                                height="44"
                                fill="none"
                                stroke="blue"
                                stroke-width="2px"
                                rx="2px"
                            />

                            <template v-if="G">
                                <template v-for="(p, i) in G.players">
                                    <rect
                                        v-if="canBuyFromPlayerFactory(p)"
                                        :key="'PHF' + i"
                                        :x="6 + i * 250"
                                        y="158"
                                        width="188"
                                        height="44"
                                        fill="none"
                                        stroke="blue"
                                        stroke-width="2px"
                                        rx="2px"
                                    />
                                    <rect
                                        v-if="canBuyFromPlayerWarehouse(p)"
                                        :key="'PHW' + i"
                                        :x="6 + i * 250"
                                        y="248"
                                        width="236"
                                        height="44"
                                        fill="none"
                                        stroke="blue"
                                        stroke-width="2px"
                                        rx="2px"
                                    />
                                </template>
                            </template>
                        </template>
                    </template>

                    <use xlink:href="#moving" />
                    <use xlink:href="#dragged" />
                </svg>
            </div>

            <div class="journal-and-chat" :class="{ analysis: preferences.analysis }">
                <div class="mobile-panel-tabs"></div>
                <InlineLog id="container-journal-panel" v-if="G" :entries="logReversed.slice().reverse()" />
                <div id="container-chat-panel" class="chat-host"></div>
            </div>
            <div class="chat-shortcut-host" v-show="!preferences.analysis"></div>
        </div>

        <div v-if="G" :class="['modal', { visible: logVisible }]">
            <div class="modal-content">
                <span class="close" @click="logVisible = false">&times;</span>
                <div class="modal-title">Log</div>
                <div class="modal-log">
                    <div v-for="(log, i) in logReversed" :key="'L' + i" class="log-line" v-html="log" />
                </div>
            </div>
        </div>

        <div v-if="G" :class="['modal', { visible: confirmBidVisible }]">
            <div class="modal-content">
                <div class="modal-title">Confirm total bid of ${{ totalBid }}?</div>
                <div style="text-align: center">
                    <button class="confirmButton" @click="confirmBid()">Confirm</button>
                    <button class="confirmButton" @click="confirmBidVisible = false">Cancel</button>
                </div>
            </div>
        </div>

        <div v-if="G" :class="['modal', { visible: confirmSailVisible }]">
            <div class="modal-content">
                <div class="modal-title">End your turn and start an auction?</div>
                <div style="text-align: center">
                    <button class="confirmButton" @click="confirmSail()">Confirm</button>
                    <button class="confirmButton" @click="confirmSailVisible = false">Cancel</button>
                </div>
            </div>
        </div>

        <div v-if="G" :class="['modal', { visible: endScoreVisible }]">
            <div
                class="modal-content final-score-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="final-score-title"
                @keydown.esc="endScoreVisible = false"
            >
                <div class="final-score-header">
                    <h2 id="final-score-title" class="modal-title">Final Score</h2>
                    <button class="close" aria-label="Close" @click="endScoreVisible = false">&times;</button>
                </div>
                <div class="final-score-scroll" tabindex="0" role="region" aria-labelledby="final-score-title">
                    <table class="final-score-table">
                        <tr>
                            <th><div>Player</div></th>
                            <th v-for="player in G.players" :key="'FS' + player.id">
                                <div
                                    :style="{
                                        backgroundColor: playerColors[player.id],
                                        color: playerTextColor(playerColors[player.id]),
                                    }"
                                >
                                    {{ player.name }}
                                </div>
                            </th>
                        </tr>
                        <tr
                            v-for="(cat, i) in [
                                'Money',
                                '$10 containers',
                                '$5/$10 containers',
                                '$6 containers',
                                '$4 containers',
                                '$2 containers',
                                'Discarded color',
                                'Containers in Warehouses ($2 each)',
                                G.options.offshoreIsland
                                    ? 'Containers on Ship and in Holding ($3 each)'
                                    : 'Containers on Ship ($3 each)',
                                'Loans (-$11 each)',
                            ]"
                            :key="'FC_' + cat"
                        >
                            <td>{{ cat }}</td>
                            <td v-for="player in G.players" :key="'FS' + player.id + i">
                                <div
                                    :style="i === 6 || i === 9 ? 'color: red;' : 'color: green;'"
                                    v-html="getFinalScoreHTML(player, i)"
                                />
                            </td>
                        </tr>
                        <tr>
                            <td>Final Score</td>
                            <td v-for="player in G.players" :key="'FS' + player.id + 'money'">
                                <div
                                    style="font-weight: bold"
                                    :style="player.money < 0 ? 'color: red;' : 'color: green;'"
                                >
                                    {{ player.money > 0 ? '$' + player.money : '-$' + Math.abs(player.money) }}
                                </div>
                            </td>
                        </tr>
                    </table>
                </div>
            </div>
        </div>
    </div>
</template>
<script lang="ts">
import InlineLog from './InlineLog.vue';
import OffshoreBank from './OffshoreBank.vue';
import { legalBankAction } from '../offshore-actions';
import { OffshoreMotion } from '../offshore-motion';
import { isPlatformUndoActive, undoSecondsLeft } from '../platform-undo';
import { islandValue } from '../island-value';
import ColorBlindButton from './buttons/ColorBlindButton.vue';
import { colorBadgeHtml } from '../color-blind';
import { playerColors, playerTextColor, playerSymbol } from '../player-colors';
import { journalPieces } from '../journal-pieces';
import { journalOrder } from '../journal-order';
import { offshoreJournal, offshoreWinJournal } from '../offshore-journal';
import { Vue, Component, Prop, Watch, Provide, ProvideReactive } from 'vue-property-decorator';
import { bidRevision, MoveName, ended, isLoanReversal, move as engineMove } from 'container-engine';
import type { GameState, Move } from 'container-engine';
import { EventEmitter } from 'events';
import { groupBy, isEqual } from 'lodash';
import { ContainerState, DropZoneType, Piece, PieceType, ShipType, UIData, Preferences } from '../types/ui-data';
import { ContainerColor, ShipPosition } from 'container-engine/src/gamestate';
import { Container, Factory, Warehouse, Ship, LoanCard, Piece as PieceComponent } from './pieces';
import { Button, PassButton, UndoButton, UndoMoveButton, LogButton, SoundButton, HelpButton } from './buttons';
import PlayerBoard from './PlayerBoard.vue';
import PointCard from './PointCard.vue';
import DropZone from './DropZone.vue';
import Calculator from './Calculator.vue';
import { GameEventName, LogMove } from 'container-engine/src/log';

@Component({
    created(this: Game) {
        this.communicator.on('pieceDrop', this.onPieceDrop);
        this.$on('hook:beforeDestroy', () => this.communicator.off('pieceDrop', this.onPieceDrop));
    },
    components: {
        InlineLog,
        OffshoreBank,
        PlayerBoard,
        Container,
        Factory,
        Warehouse,
        LoanCard,
        PointCard,
        Ship,
        PassButton,
        UndoButton,
        UndoMoveButton,
        LogButton,
        SoundButton,
        ColorBlindButton,
        HelpButton,
        DropZone,
        Calculator,
        Button,
    },
})
export default class Game extends Vue {
    @Prop()
    private state?: GameState;

    @Prop()
    @ProvideReactive()
    player?: number;

    @Prop()
    emitter!: EventEmitter;

    @Prop()
    tutorialMove?: (move: Move) => void;

    @Prop({ default: false })
    interactionDisabled!: boolean;

    // BGS offers solo untimed undo and timed multiplayer undo through the same control.
    @Prop({ default: false })
    undoAvailable!: boolean;

    @Prop({ default: null })
    undoExpiresAt!: number | null;

    undoPending = false;
    undoNow = Date.now();
    private undoTimer: ReturnType<typeof setTimeout> | null = null;

    @Watch('undoAvailable', { immediate: true })
    onUndoAvailableChanged(available: boolean) {
        if (!available) this.undoPending = false;
        this.scheduleUndoTick();
    }

    @Watch('undoExpiresAt', { immediate: true })
    onUndoDeadlineChanged() {
        this.scheduleUndoTick();
    }

    get undoCountdown(): number | null {
        return undoSecondsLeft({ available: this.undoAvailable, expiresAt: this.undoExpiresAt }, this.undoNow);
    }

    scheduleUndoTick() {
        if (this.undoTimer !== null) clearTimeout(this.undoTimer);
        this.undoTimer = null;
        this.undoNow = Date.now();
        if (!this.undoAvailable || this.undoExpiresAt === null || this.undoExpiresAt <= this.undoNow) return;
        const left = this.undoExpiresAt - this.undoNow;
        this.undoTimer = setTimeout(() => this.scheduleUndoTick(), Math.min(left, left % 1000 || 1000) + 10);
    }

    @Prop()
    @ProvideReactive()
    preferences!: Preferences;

    @Provide()
    ui: UIData = {
        dragged: null,
        selected: null,
        waitingAnimations: 0,
    };

    @Provide()
    communicator: EventEmitter = new EventEmitter();

    @ProvideReactive()
    G?: GameState | null = null;

    get ownIslandValue() {
        const ownPlayer = this.player == null ? undefined : this.G?.players[this.player];
        return ownPlayer ? islandValue(ownPlayer) : undefined;
    }

    // Pieces
    containers: Piece[] = [];
    factories: Piece[] = [];
    warehouses: Piece[] = [];
    warehousesBuilt: Piece[] = [];
    loanCards: Piece[] = [];
    ships: ShipType[] = [];

    ownerSymbol(index: number) {
        return playerSymbol(index, this.preferences);
    }

    get playerColors() {
        return playerColors(this.preferences);
    }
    playerTextColor = playerTextColor;

    animationQueue: Array<Function> = [];

    logVisible = false;
    endScoreVisible = false;
    confirmBidVisible = false;
    confirmSailVisible = false;

    totalBid: number = 0;

    // Tentative-turn buffer: the moves of the current, not-yet-committed turn. The full
    // buffer is (re)sent to the platform on every action and replayed server-side from
    // the last committed state; undo simply pops the last move from it.
    turnMoves: Move[] = [];

    // Last committed state received from the platform. Undoing replays the shortened
    // turn buffer from this state; when the buffer empties, the preview resets to it
    // without any server call (the platform's saved state IS the turn start).
    committedState: GameState | null = null;

    @Watch('state', { immediate: true })
    onStateChanged(state: GameState) {
        if (state) this.undoPending = false;
        if (state && state.newTurn !== false) {
            if (this.committedState && state.log.length < this.committedState.log.length) {
                // Moves were taken back (BGS undo or replay): choices drafted in the later
                // position no longer apply.
                this.resetDrafts();
            }
            // Committed state: the previous turn is final, clear the turn buffer.
            // Tentative states (newTurn === false) are only ever our own turn in
            // progress, echoed back by the server — keep the buffer for those.
            this.committedState = JSON.parse(JSON.stringify(state));
            this.turnMoves = [];
        } else if (state && !this.matchesTurnBuffer(state)) {
            // Stale tentative echo: server responses can arrive after the buffer has
            // changed (a move was undone — possibly down to an empty buffer, which
            // re-emits nothing — or another move was made before the echo landed).
            // Applying it would transiently show a phantom or regressed move; the echo
            // for the current buffer (if any) will follow, so just drop this one.
            return;
        } else if (state) {
            // Matching tentative echo: the server replayed exactly the current turn
            // buffer, which the local preview already painted synchronously when the
            // move was made (sendMove/undo). Replacing the state again would rebuild
            // every piece while the drop animation is still in flight — the piece
            // shows at its destination instantly AND tweens there from the drop point.
            return;
        }

        this.replaceState(state);
    }

    /**
     * A tentative state is a valid preview only if it is the server's replay of
     * exactly the current turn buffer: the visible log must extend the committed log
     * by precisely the buffered moves, in order. (All tentative moves are visible-log
     * moves — bids and bid-phase loans go to the hidden log but commit immediately.)
     */
    matchesTurnBuffer(state: GameState): boolean {
        if (!this.committedState) {
            return false;
        }

        const committedLength = this.committedState.log.length;

        if (state.log.length !== committedLength + this.turnMoves.length) {
            return false;
        }

        return state.log
            .slice(committedLength)
            .every((item, i) => item.type === 'move' && isEqual(item.move, this.turnMoves[i]));
    }

    private offshoreMotion = new OffshoreMotion();

    beforeDestroy() {
        if (this.undoTimer !== null) clearTimeout(this.undoTimer);
        this.offshoreMotion.destroy();
    }

    replaceState(state: GameState) {
        this.offshoreMotion.transition(this.$el, this.G, state, (callback) => this.$nextTick(callback));
        this.ui.selected = null;
        this.G = JSON.parse(JSON.stringify(state));

        this.createPieces();
        if (this.G?.offshoreBank?.decision?.player === this.player) {
            this.$nextTick(() => {
                this.$el.querySelector('.bank-decision')?.scrollIntoView?.({ block: 'nearest', inline: 'start' });
                // Payment choices and their fixed destination share the left bank edge.
                if (this.G?.offshoreBank?.decision?.kind === 'distribute') {
                    (this.$refs.boardScroll as HTMLElement).scrollLeft = 0;
                }
            });
        } else if (this.canMove && this.getCurrentPlayerMoves()[MoveName.LoadBankContainer]?.length) {
            this.$nextTick(() =>
                this.$el
                    .querySelector(`.bank-berth[data-owner="${this.player}"]`)
                    ?.scrollIntoView?.({ block: 'nearest', inline: 'start' })
            );
        }
    }

    createPieces() {
        // Containers
        this.containers = [];
        this.G?.players.forEach((player, pi) => {
            let grouped = groupBy(player.containersOnFactoryStore, (c) => c.price);
            Object.keys(grouped).forEach((price) => {
                grouped[price].forEach((container, ci) => {
                    this.containers.push({
                        id: container.piece.id,
                        x: 8 + pi * 250 + (container.price - 1) * 48 + (ci % 2) * 20,
                        y: 160 + Math.floor(ci / 2) * 10,
                        rotate: 0,
                        color: container.piece.color.toString(),
                        owner: pi,
                        state: ContainerState.OnFactoryStore,
                    });
                });
            });

            grouped = groupBy(player.containersOnWarehouseStore, (c) => c.price);
            Object.keys(grouped).forEach((price) => {
                grouped[price].forEach((container, ci) => {
                    this.containers.push({
                        id: container.piece.id,
                        x: 8 + pi * 250 + (container.price - 2) * 48 + (ci % 2) * 20,
                        y: 250 + Math.floor(ci / 2) * 10,
                        rotate: 0,
                        color: container.piece.color.toString(),
                        owner: pi,
                        state: ContainerState.OnWarehouseStore,
                    });
                });
            });

            let lastColor;
            let offset = 0;
            player.containersOnIsland
                .sort((a, b) => a.color.localeCompare(b.color))
                .forEach((container, ci) => {
                    if (container.color !== lastColor) offset += 10;

                    if (player.containersOnIsland.length <= 28) {
                        this.containers.push({
                            id: container.id,
                            x: 860 + offset + 12 * ci,
                            y: 445 + 44 * pi,
                            rotate: 90,
                            color: container.color.toString(),
                            owner: pi,
                            state: ContainerState.OnIsland,
                        });
                    } else {
                        this.containers.push({
                            id: container.id,
                            x: 860 + offset + 6 * ci,
                            y: 435 + 44 * pi + 20 * (ci % 2),
                            rotate: 90,
                            color: container.color.toString(),
                            owner: pi,
                            state: ContainerState.OnIsland,
                        });
                    }

                    lastColor = container.color;
                });
        });

        if (this.G?.containersLeft) {
            let c = {};
            this.G?.containersLeft.sort().forEach((container) => {
                if (!c[container.color]) {
                    c[container.color] = 0;
                }

                const offset = 120 * Object.values(ContainerColor).indexOf(container.color);
                this.containers.push({
                    id: container.id,
                    x: 10 + offset + 22 * (c[container.color] % 5),
                    y: 40 + Math.floor(c[container.color] / 5) * 12,
                    rotate: 0,
                    color: container.color.toString(),
                    owner: -1,
                    state: ContainerState.OnBoard,
                });

                c[container.color]++;
            });
        }

        // Factories
        this.factories = [];
        this.G?.players.forEach((player, pi) => {
            player.factories.forEach((factory, i) => {
                this.factories.push({
                    id: factory.id,
                    x: 28 + pi * 250 + i * 48,
                    y: 140,
                    owner: player.id,
                    color: factory.color.toString(),
                });
            });
        });

        if (this.G?.factoriesLeft) {
            let c = 0;
            let lastColor;
            this.G?.factoriesLeft.sort().forEach((factory) => {
                if (lastColor !== factory.color) {
                    c = 0;
                }

                const offset = 120 * Object.values(ContainerColor).indexOf(factory.color);
                this.factories.push({
                    id: factory.id,
                    x: 20 + offset + 22 * (c % 5),
                    y: 20 + Math.floor(c / 5) * 12,
                    owner: -1,
                    color: factory.color.toString(),
                });
                lastColor = factory.color;
                c++;
            });
        }

        // Warehouses
        this.warehouses = [];
        this.G?.players.forEach((player, pi) => {
            for (let c = 0; c < player.warehouses.length; c++) {
                this.warehouses.push({
                    id: player.warehouses[c].id,
                    x: 13 + pi * 250 + c * 48,
                    y: 210,
                    owner: player.id,
                });
            }
        });

        if (this.G?.warehousesLeft) {
            for (let c = 0; c < this.G.warehousesLeft.length; c++) {
                this.warehouses.push({
                    id: this.G.warehousesLeft[c].id,
                    x: 620 + 32 * (c % 13),
                    y: 15 + Math.floor(c / 13) * 32,
                    owner: -1,
                });
            }
        }

        // Loan Cards
        this.loanCards = [];
        this.G?.loansLeft.forEach((loan, i) => {
            this.loanCards.push({ id: loan.id, x: 1050 + i, y: 29 - i * 2, owner: -1 });
        });

        this.G?.players.forEach((player, pi) => {
            player.loans.forEach((loan, c) => {
                this.loanCards.push({ id: loan.id, x: 205 + pi * 250 + c * 7, y: 135 - c * 7, owner: player.id });
            });
        });

        // Ships
        this.ships = [];
        this.G?.players.forEach((player, pi) => {
            const color = this.playerColors[pi];
            switch (player.ship.shipPosition) {
                case ShipPosition.OffshoreBank:
                    this.ships.push({
                        id: player.ship.piece.id,
                        x: 373,
                        y: 663 + pi * 42,
                        rotate: 90,
                        color,
                        containers: player.ship.containers,
                        owner: pi,
                        position: player.ship.shipPosition,
                    });
                    break;

                case ShipPosition.OpenSea:
                    this.ships.push({
                        id: player.ship.piece.id,
                        x: 380 + pi * 44,
                        y: 480,
                        rotate: 0,
                        color,
                        containers: player.ship.containers,
                        owner: pi,
                        position: player.ship.shipPosition,
                    });
                    break;

                case ShipPosition.Island:
                    this.ships.push({
                        id: player.ship.piece.id,
                        x: 800,
                        y: 410 + pi * 44,
                        rotate: 90,
                        color,
                        containers: player.ship.containers,
                        owner: pi,
                        position: player.ship.shipPosition,
                    });
                    break;

                default:
                    const otherPlayer = Number.parseInt(player.ship.shipPosition[12]);
                    const harbor = Number.parseInt(player.ship.shipPosition[13]);
                    this.ships.push({
                        id: player.ship.piece.id,
                        x: 26 + 250 * otherPlayer + 62 * (harbor - 1),
                        y: 305,
                        rotate: 0,
                        color,
                        containers: player.ship.containers,
                        owner: pi,
                        position: player.ship.shipPosition,
                    });
                    break;
            }
        });
    }

    @Watch('ui.waitingAnimations')
    updateUI() {
        if (this.ui.waitingAnimations > 0) {
            return;
        }

        if (this.animationQueue.length > 0) {
            this.animationQueue.shift()!();
            setTimeout(() => this.updateUI());
            return;
        }
    }

    mobilePlayer: number | null = null;

    get mobileOffers() {
        if (!this.canMove || this.mobilePlayer === null || this.mobilePlayer === this.player) return [];
        const seller = this.G!.players[this.mobilePlayer];
        const seen = new Set<string>();
        return this.containers
            .filter((c) => c.owner === this.mobilePlayer && this.canDragContainer(c))
            .flatMap((c) => {
                const store =
                    c.state === ContainerState.OnFactoryStore
                        ? seller.containersOnFactoryStore
                        : seller.containersOnWarehouseStore;
                const item = store.find((item) => item.piece.id === c.id);
                if (!item) return [];
                const key = `${c.color}-${c.state}-${item.price}`;
                if (seen.has(key)) return [];
                seen.add(key);
                const colourName = c.color === 'darkslategray' ? 'dark green' : c.color;
                return [
                    {
                        id: c.id,
                        colour: c.color,
                        price: item.price,
                        label: `Buy ${colourName} container for $${item.price}`,
                    },
                ];
            });
    }

    selectContainer(id: string) {
        const pieces = this.$refs.containerPieces as Container[];
        const piece = pieces.find((piece) => piece.pieceId === id);
        if (piece?.canDrag) this.ui.selected = piece;
    }

    supporterBadge(index: number) {
        return this.preferences.bgs?.players?.[index]?.pro ? this.preferences.bgs.supporterBadge : undefined;
    }

    viewPlayerBoard(index: number) {
        this.mobilePlayer = index;
        this.$nextTick(() => {
            const board = this.$refs.boardScroll as HTMLElement;
            board?.scrollTo?.({
                left: (index * 250 * board.scrollWidth) / 1250,
                behavior: this.bankCashOffer ? 'auto' : 'smooth',
            });
        });
    }

    get containerActions() {
        const container = this.ui.selected as Container | null;
        if (!this.canMove || !container?.canDrag || container.pieceType !== PieceType.Container) return null;
        const moves = this.getCurrentPlayerMoves();
        const own = container.owner === this.player;
        const choices: { label: string; data: { type: DropZoneType; price?: number } }[] = [];
        let title = '';
        const prices = (type: DropZoneType, start: number, end: number) => {
            for (let price = start; price <= end; price++) choices.push({ label: `$${price}`, data: { type, price } });
        };
        if (container.state === ContainerState.OnBoard || (container.state === ContainerState.OnFactoryStore && own)) {
            title = 'Factory selling price';
            if (
                container.state === ContainerState.OnBoard ||
                moves[MoveName.ArrangeFactory]?.some((c) => c.id === container.pieceId)
            ) {
                prices(DropZoneType.FactoryStore, 1, 4);
            }
        } else if (container.state === ContainerState.OnFactoryStore) {
            const source = this.G!.players[container.owner!].containersOnFactoryStore.find(
                (c) => c.piece.id === container.pieceId
            );
            title = `Buy for $${source!.price} · Warehouse selling price`;
            prices(DropZoneType.WarehouseStore, 2, 6);
        } else if (container.state === ContainerState.OnWarehouseStore && own) {
            title = 'Warehouse selling price';
            if (moves[MoveName.ArrangeWarehouse]?.some((c) => c.id === container.pieceId))
                prices(DropZoneType.WarehouseStore, 2, 6);
        } else if (container.state === ContainerState.OnWarehouseStore) {
            const source = this.G!.players[container.owner!].containersOnWarehouseStore.find(
                (c) => c.piece.id === container.pieceId
            );
            title = 'Load your ship';
            choices.push({ label: `Buy for $${source!.price}`, data: { type: DropZoneType.Ship } });
        }
        if (own && moves[MoveName.DomesticSale]?.some((c) => c.id === container.pieceId)) {
            choices.push({ label: 'Domestic sale', data: { type: DropZoneType.Supply } });
        }
        return choices.length ? { title, colour: container.color, choices } : null;
    }

    placeSelectedContainer(data: { type: DropZoneType; price?: number }) {
        if (this.canMove && this.ui.selected?.canDrag) this.onPieceDrop(this.ui.selected as PieceComponent, data);
    }

    onPieceDrop(e: PieceComponent, d: any) {
        if (this.bankCashOffer) return;
        this.ui.selected = null;
        const currentPlayer = this.G!.currentPlayers[0];
        switch (e.pieceType) {
            case PieceType.Warehouse:
                this.sendMove({ name: MoveName.BuyWarehouse, data: true, extraData: { id: e.pieceId } });
                break;

            case PieceType.Factory:
                const factory = e as Factory;
                this.sendMove({
                    name: MoveName.BuyFactory,
                    data: factory.color,
                    extraData: { id: factory.pieceId, color: factory.color },
                });
                break;

            case PieceType.Container:
                const container = e as Container;
                if (d.type === 'offshoreBid') {
                    this.sendBankContainerBid(container.pieceId);
                } else if (container.state == ContainerState.OnBoard) {
                    if (d.type == DropZoneType.FactoryStore) {
                        this.sendMove({
                            name: MoveName.Produce,
                            data: container.color,
                            extraData: { piece: { id: container.pieceId, color: container.color }, price: d.price },
                        });
                    }
                } else if (container.state == ContainerState.OnFactoryStore) {
                    if (d.type == DropZoneType.FactoryStore) {
                        if (
                            this.G!.players[currentPlayer].containersOnFactoryStore.find(
                                (c) => c.piece.id == e.pieceId
                            )!.price === d.price
                        ) {
                            return;
                        }

                        this.sendMove({
                            name: MoveName.ArrangeFactory,
                            data: { id: container.pieceId, color: container.color },
                            extraData: { price: d.price },
                        });
                    } else if (d.type == DropZoneType.WarehouseStore) {
                        this.sendMove({
                            name: MoveName.BuyFromFactory,
                            data: { player: container.owner, piece: { id: container.pieceId, color: container.color } },
                            extraData: { price: d.price },
                        });
                    } else if (d.type == DropZoneType.Supply) {
                        this.sendMove({
                            name: MoveName.DomesticSale,
                            data: { id: container.pieceId, color: container.color },
                        });
                    }
                } else if (container.state == ContainerState.OnWarehouseStore) {
                    if (d.type == DropZoneType.WarehouseStore) {
                        if (
                            this.G!.players[currentPlayer].containersOnWarehouseStore.find(
                                (c) => c.piece.id == e.pieceId
                            )!.price === d.price
                        ) {
                            return;
                        }

                        this.sendMove({
                            name: MoveName.ArrangeWarehouse,
                            data: { id: container.pieceId, color: container.color },
                            extraData: { price: d.price },
                        });
                    } else if (d.type == DropZoneType.Ship) {
                        this.sendMove({
                            name: MoveName.BuyFromWarehouse,
                            data: { player: container.owner, piece: { id: container.pieceId, color: container.color } },
                        });
                    } else if (d.type == DropZoneType.Supply) {
                        this.sendMove({
                            name: MoveName.DomesticSale,
                            data: { id: container.pieceId, color: container.color },
                        });
                    }
                }

                break;

            case PieceType.Ship:
                const player = this.G!.players[currentPlayer];
                if (d.type.startsWith('playerHarbor')) {
                    if (!player.ship.shipPosition.startsWith('playerHarbor'))
                        this.sendMove({ name: MoveName.Sail, data: d.type });
                } else if (d.type === DropZoneType.OffshoreBank) {
                    this.sendMove({ name: MoveName.Sail, data: ShipPosition.OffshoreBank });
                } else if (d.type === DropZoneType.OpenSea) {
                    if (player.ship.shipPosition !== ShipPosition.OpenSea)
                        this.sendMove({ name: MoveName.Sail, data: ShipPosition.OpenSea });
                } else if (d.type === DropZoneType.IslandHarbor) {
                    if (player.ship.shipPosition !== ShipPosition.Island) {
                        this.confirmSailVisible = true;
                    }
                }

                break;

            case PieceType.Loan:
                const loan = e as LoanCard;
                if (loan.owner == -1 && d.type == DropZoneType.GetLoan) {
                    this.sendMove({ name: MoveName.GetLoan, data: true });
                } else if (loan.owner !== -1 && d.type == DropZoneType.PayLoan) {
                    this.sendMove({ name: MoveName.PayLoan, data: true });
                }

                break;
        }

        this.updateUI();
    }

    getName(bidder) {
        return this.G!.players[bidder].name;
    }

    pass() {
        this.sendMove({ name: MoveName.Pass, data: true });
    }

    undo() {
        if (this.turnMoves.length === 0 || !this.committedState) {
            return;
        }

        this.turnMoves.pop();

        // Rebuild the local preview by replaying the shortened buffer from the last
        // committed state (fake mode: no side effects like upkeep or game end).
        let state: GameState = JSON.parse(JSON.stringify(this.committedState));
        for (const move of this.turnMoves) {
            state = engineMove(state, move, this.player!, true);
        }

        this.replaceState(state);

        if (this.turnMoves.length > 0) {
            // Resend the shortened turn so the server echoes the matching tentative state
            this.emitter.emit('move', [...this.turnMoves]);
        }
        // Empty buffer: nothing to send — nothing was ever persisted for this turn
    }

    /**
     * BGS's "Undo my move" (games against bots): unlike `undo`, it takes back the last
     * *saved* move, and the AI replies to it. BGS then sends the earlier state.
     * A method, like the other `can*` checks: host preferences such as `analysis` are not
     * reactive, so a cached computed would miss them.
     */
    canUndoMove() {
        return (
            isPlatformUndoActive({ available: this.undoAvailable, expiresAt: this.undoExpiresAt }, this.undoNow) &&
            !this.tutorialMove &&
            !this.interactionDisabled &&
            !this.preferences.analysis &&
            this.player != null &&
            !!this.G?.players[this.player] &&
            !ended(this.G) &&
            // Unsaved moves of the current turn are taken back with `undo` first.
            this.turnMoves.length === 0
        );
    }

    requestUndo() {
        // Compare with the real clock as well: a click can land between the last paint and timer expiry.
        if (
            this.undoPending ||
            !this.canUndoMove() ||
            !isPlatformUndoActive({ available: this.undoAvailable, expiresAt: this.undoExpiresAt })
        )
            return;
        this.undoPending = true;
        this.resetDrafts();
        this.emitter.emit('undo');
    }

    // Bumped to remount the bid calculator, whose typed amount is local.
    draftsVersion = 0;

    /** Discard unsent choices: selection, bid drafts and pending confirmations. */
    resetDrafts() {
        this.resetBankDraft();
        this.ui.selected = null;
        this.editingBid = null;
        this.confirmBidVisible = false;
        this.confirmBidRevision = null;
        this.totalBid = 0;
        this.confirmSailVisible = false;
        this.draftsVersion++;
    }

    loan(event) {
        const loan = event as LoanCard;
        if (loan.owner == -1) {
            this.sendMove({ name: MoveName.GetLoan, data: true });
        } else if (loan.owner == this.player) {
            this.sendMove({ name: MoveName.PayLoan, data: true });
        }
    }

    editingBid: string | null = null;
    get revisableBid() {
        return !this.interactionDisabled && this.G && this.player != null
            ? bidRevision(this.G, this.player)
            : undefined;
    }
    get changingBid() {
        return !!this.editingBid && this.editingBid === this.revisableBid;
    }
    get submittedBid(): number {
        const player = this.G!.players[this.player!];
        return this.G!.highestBidders.length ? player.additionalBid : player.bid;
    }
    bid(event) {
        if (this.G!.highestBidders.length > 0) {
            this.confirmBidVisible = true;
            this.totalBid = this.G!.players[this.player!].bid + event;
            this.confirmBidRevision = this.changingBid ? this.editingBid : null;
        } else if (this.changingBid) {
            this.sendMove({ name: MoveName.Bid, data: true, extraData: { price: event }, revision: this.editingBid! });
            this.editingBid = null;
        } else {
            this.sendMove({ name: MoveName.Bid, data: true, extraData: { price: event } });
        }
    }

    confirmBidRevision: string | null = null;
    confirmBid() {
        this.confirmBidVisible = false;
        if (this.confirmBidRevision && this.confirmBidRevision !== this.revisableBid) return;
        this.sendMove({
            name: MoveName.Bid,
            data: true,
            extraData: { price: this.totalBid - this.G!.players[this.player!].bid },
            ...(this.confirmBidRevision ? { revision: this.confirmBidRevision } : {}),
        });
        this.totalBid = 0;
        if (this.confirmBidRevision) this.editingBid = null;
        this.confirmBidRevision = null;
    }

    @Watch('G')
    @Watch('player')
    @Watch('interactionDisabled')
    resetBankDraftForState() {
        this.resetBankDraft(false);
    }
    resetBankDraft(animate = true) {
        if (animate && this.bankCashOffer && this.offshoreContainers.size)
            this.offshoreMotion.draftTransition(this.$el, this.offshoreContainers, (callback) =>
                this.$nextTick(callback)
            );
        this.selectedBankReturn = null;
        this.bankDraft = null;
        this.offshoreContainers = new Set();
        this.bankBidError = false;
    }
    selectedBankReturn: string | null = null;
    get bankReturnCargo() {
        const decision = this.G?.offshoreBank?.decision;
        if (!this.canMove || decision?.kind !== 'return') return undefined;
        return decision.containers.find(
            (c) =>
                c.container.piece.id === this.selectedBankReturn &&
                this.getCurrentPlayerMoves()[MoveName.ReturnBankContainer]?.some(
                    (piece) => piece.id === c.container.piece.id
                )
        );
    }
    get bankReturnPrices() {
        const cargo = this.bankReturnCargo;
        if (!cargo) return [];
        return [1, 2, 3, 4, 5, 6].filter((price) =>
            legalBankAction(this.G!, this.player, {
                name: MoveName.ReturnBankContainer,
                data: cargo.container.piece,
                extraData: { price },
            })
        );
    }
    selectBankReturn(id: string) {
        this.selectedBankReturn = id;
        if (this.bankReturnCargo) {
            this.viewPlayerBoard(this.player!);
            this.$nextTick(() => (this.$el.querySelector('.bank-return-destination') as SVGElement)?.focus?.());
        }
    }
    returnBankContainer(price: number) {
        const cargo = this.bankReturnCargo;
        if (!cargo || !this.bankReturnPrices.includes(price)) return;
        this.sendBankMove({ name: MoveName.ReturnBankContainer, data: cargo.container.piece, extraData: { price } });
        this.selectedBankReturn = null;
        this.viewBank();
    }
    bankDraft: { type: 'cash' | 'containers'; lot: number } | null = null;
    bankBidError = false;
    offshoreContainers = new Set<string>();
    viewBank(action = false) {
        this.$nextTick(() => {
            const target = this.$el.querySelector(
                action
                    ? this.bankCashOffer
                        ? '.bank-draft-focus'
                        : '.bank-draft'
                    : this.G?.offshoreBank?.decision
                    ? '.bank-decision'
                    : '.bank-board'
            );
            target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
        });
    }
    chooseBankOffer(offer: { type: 'cash' | 'containers'; lot: number }) {
        if (
            !this.canMove ||
            !this.getCurrentPlayerMoves()[MoveName.CallBank]?.some((o) => o.type === offer.type && o.lot === offer.lot)
        )
            return;
        this.resetBankDraft();
        this.ui.selected = null;
        (this.ui.dragged as PieceComponent | null)?.cancelDrag();
        this.bankDraft = { ...offer };
        this.draftsVersion++;
        if (offer.type === 'cash') {
            this.viewPlayerBoard(this.player!);
            this.$nextTick(() =>
                this.$el.querySelector('.bid-eligible')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
            );
        } else this.viewBank(true);
    }
    sendBankMove(action: Move) {
        if (this.canMove && this.G && legalBankAction(this.G, this.player, action)) {
            this.resetBankDraft(false);
            this.sendMove(action);
        } else this.bankBidError = true;
    }
    bankCalculatorKey(event: KeyboardEvent) {
        const calculator = this.$refs.bankCalculator as Calculator;
        if (/^[0-9]$/.test(event.key)) {
            event.preventDefault();
            calculator.add(Number(event.key));
        } else if (event.key === 'Backspace') {
            event.preventDefault();
            calculator.del();
        } else if (event.key === 'Enter' && event.target === calculator.$el) {
            event.preventDefault();
            calculator.bid();
        }
    }
    bankBid(cash: number) {
        if (this.bankDraft?.type !== 'containers') return;
        if (cash === 0) {
            this.resetBankDraft();
            return;
        }
        this.sendBankMove({ name: MoveName.CallBank, data: { ...this.bankDraft }, extraData: { cash } });
    }

    get bankBidCargo() {
        if (!this.canMove) return [];
        const p = this.G!.players[this.player!];
        return [...p.containersOnFactoryStore, ...p.containersOnWarehouseStore]
            .filter((c) => !c.moved)
            .map((c) => ({ ...c.piece, price: c.price }));
    }
    get bankBidZones() {
        if (!this.bankCashOffer) return [];
        const eligible = new Set(this.bankBidCargo.map((c) => c.id));
        const p = this.G!.players[this.player!];
        return [
            { district: 'factory', cargo: p.containersOnFactoryStore, y: 158, width: 188 },
            { district: 'warehouse', cargo: p.containersOnWarehouseStore, y: 248, width: 236 },
        ].filter((zone) => zone.cargo.some((c) => eligible.has(c.piece.id)));
    }
    get bankContainerHighlights() {
        return this.bankCashOffer ? this.bankBidCargo.map((c) => c.id) : [];
    }
    get bankCashOffer() {
        return !!this.canMove && this.bankDraft?.type === 'cash';
    }
    bankContainerBid(): Move | undefined {
        if (!this.bankCashOffer) return;
        return {
            name: MoveName.CallBank,
            data: { ...this.bankDraft! },
            extraData: { containers: Array.from(this.offshoreContainers) },
        };
    }
    get validContainerBid() {
        const action = this.bankContainerBid();
        return !!action && !!this.G && legalBankAction(this.G, this.player, action);
    }
    confirmBankContainers() {
        const action = this.bankContainerBid();
        if (action) this.sendBankMove(action);
    }
    sendBankContainerBid(pieceId: string) {
        this.toggleBankContainer(pieceId);
    }
    toggleBankContainer(id: string) {
        if (!this.bankContainerHighlights.includes(id)) return;
        this.offshoreMotion.draftTransition(this.$el, [id], (callback) => this.$nextTick(callback));
        const selected = new Set(this.offshoreContainers);
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
        this.offshoreContainers = selected;
    }
    confirmSail() {
        this.confirmSailVisible = false;
        this.sendMove({ name: MoveName.Sail, data: ShipPosition.Island });
    }

    accept(bidder) {
        this.sendMove({ name: MoveName.Accept, data: bidder });
    }

    decline() {
        this.sendMove({ name: MoveName.Decline, data: true });
    }

    sendMove(move: Move) {
        if (this.bankCashOffer) return;
        if (
            [
                MoveName.CallBank,
                MoveName.LoadBankContainer,
                MoveName.ReturnBankContainer,
                MoveName.DistributeBankContainer,
                MoveName.SeizeBankContainer,
            ].includes(move.name) ||
            (move.name === MoveName.Sail && move.data === ShipPosition.OffshoreBank)
        ) {
            if (!this.canMove || !this.G || !legalBankAction(this.G, this.player, move)) return;
        }
        if (this.tutorialMove) {
            if (!this.interactionDisabled) this.tutorialMove(move);
            return;
        }
        if (this.committedState && isLoanReversal(this.turnMoves[this.turnMoves.length - 1], move)) {
            this.undo();
            return;
        }
        // Send the WHOLE turn so far: the platform is stateless between calls and
        // replays the buffer from the last committed (saved) state.
        this.turnMoves.push(move);
        this.emitter.emit('move', [...this.turnMoves]);

        const preview = engineMove(this.G!, move, this.player!, true);

        if (preview.newTurn !== false) {
            // This move completed the turn — it can no longer be undone. The server
            // persists and broadcasts the committed state.
            this.turnMoves = [];
        }

        this.replaceState(preview);
    }

    gameEnded(G: GameState) {
        return ended(G);
    }

    get canMove() {
        return (
            !this.interactionDisabled &&
            this.player != null &&
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves
        );
    }

    canDragContainer(container: Piece) {
        if (!this.canMove || this.bankCashOffer) return false;

        const currentPlayer = this.G!.players[this.player!];
        const availableMoves = currentPlayer.availableMoves!;

        switch (container.state) {
            case ContainerState.OnBoard: {
                const available = availableMoves[MoveName.Produce];
                return (
                    available &&
                    available.indexOf(container.color as ContainerColor) != -1 &&
                    currentPlayer.produced.indexOf(container.color as ContainerColor) == -1
                );
            }

            case ContainerState.OnFactoryStore: {
                if (container.owner == currentPlayer.id) {
                    return (
                        availableMoves[MoveName.ArrangeFactory]?.find((c) => c.id == container.id) ||
                        availableMoves[MoveName.DomesticSale]?.find((c) => c.id == container.id)
                    );
                } else {
                    return availableMoves[MoveName.BuyFromFactory]?.find((a) => a.piece.id == container.id);
                }
            }

            case ContainerState.OnWarehouseStore: {
                if (container.owner == currentPlayer.id) {
                    return (
                        availableMoves[MoveName.ArrangeWarehouse]?.find((c) => c.id == container.id) ||
                        availableMoves[MoveName.DomesticSale]?.find((c) => c.id == container.id)
                    );
                } else {
                    return availableMoves[MoveName.BuyFromWarehouse]?.find((a) => a.piece.id == container.id);
                }
            }

            case ContainerState.OnShip:
            case ContainerState.OnIsland:
            default:
                return false;
        }
    }

    canDragFactory(factory: Piece) {
        if (!this.canMove || this.bankCashOffer) return false;

        const currentPlayer = this.G!.players[this.player!];
        const availableMoves = currentPlayer.availableMoves!;

        if (factory.owner !== -1) return false;

        const available = availableMoves[MoveName.BuyFactory];
        return available && available.find((a) => a == factory.color);
    }

    canDragWarehouse(warehouse: Piece) {
        if (!this.canMove || this.bankCashOffer) return false;

        const currentPlayer = this.G!.players[this.player!];
        const availableMoves = currentPlayer.availableMoves!;

        if (warehouse.owner !== -1) return false;

        return availableMoves[MoveName.BuyWarehouse] != undefined;
    }

    canDragLoan(loanCard: Piece) {
        if (!this.canMove || this.bankCashOffer) return false;

        const currentPlayer = this.G!.players[this.player!];
        const availableMoves = currentPlayer.availableMoves!;

        if (loanCard.owner == -1) {
            return availableMoves[MoveName.GetLoan] != undefined;
        } else if (loanCard.owner == currentPlayer.id) {
            return availableMoves[MoveName.PayLoan] != undefined;
        }

        return false;
    }

    canDragShip(ship: Piece) {
        if (!this.canMove || this.bankCashOffer) return false;

        const currentPlayer = this.G!.players[this.player!];
        const availableMoves = currentPlayer.availableMoves!;

        return availableMoves[MoveName.Sail] && this.isCurrentPlayer(ship.owner);
    }

    canPass() {
        if (!this.canMove || this.bankCashOffer) return false;

        const currentPlayer = this.G!.players[this.player!];
        const availableMoves = currentPlayer.availableMoves!;

        return !!availableMoves[MoveName.Pass];
    }

    canUndo() {
        if (this.tutorialMove) return false;
        if (!this.canMove) return false;

        // Undo scope = the current tentative turn: anything still in the buffer
        return this.turnMoves.length > 0;
    }

    get highestOffer() {
        const bidder = this.G?.players[this.G.highestBidders[0]];
        return bidder ? bidder.bid + bidder.additionalBid : 0;
    }

    canDecline() {
        if (!this.canMove) return false;

        const currentPlayer = this.G!.players[this.player!];
        const availableMoves = currentPlayer.availableMoves!;

        return !!availableMoves[MoveName.Decline];
    }

    colorBadge(color: string) {
        return colorBadgeHtml(color, !!this.preferences.colorBlind);
    }

    toggleColorBlind() {
        const value = !this.preferences.colorBlind;
        this.$set(this.preferences, 'colorBlind', value);
        this.emitter.emit('update:preference', { name: 'colorBlind', value });
    }

    toggleSound() {
        const newSound = !this.preferences.sound;

        this.emitter.emit('update:preference', { name: 'sound', value: newSound });
        this.preferences.sound = newSound;
    }

    toggleHelp() {
        const newVal = !this.preferences.disableHelp;

        this.emitter.emit('update:preference', { name: 'disableHelp', value: newVal });
        this.preferences.disableHelp = newVal;
    }

    showLog() {
        this.logVisible = true;
    }

    getStatusMessage() {
        if (!this.G || ended(this.G)) {
            return 'Game ended!';
        } else if (this.player !== undefined && this.G?.currentPlayers.includes(this.player)) {
            if (this.G.offshoreBank?.decision) return 'Choose a bank action.';
            if (this.G.players[this.player].availableMoves![MoveName.Bid]) {
                if (this.G.highestBidders.length != 0) {
                    return "It's a tie, choose your ADDITIONAL bid!";
                }

                return "It's your turn to bid!";
            }

            return "It's your turn!";
        } else {
            if (
                !this.G.log ||
                this.G.log.length == 0 ||
                this.G.log[this.G.log.length - 1].type != 'move' ||
                (this.G.log[this.G.log.length - 1] as LogMove).move.name == MoveName.Pass
            )
                return `Waiting for ${this.G!.currentPlayers.map((p) => this.G?.players[p].name).join(
                    ', '
                )} to play...`;

            const last = this.G.log[this.G.log.length - 1] as LogMove;
            const bankMessage = offshoreJournal(last, this.G);
            if (bankMessage) return bankMessage;
            let log = last.pretty;
            while (log?.indexOf('>') != -1) {
                log = log?.substr(0, log.indexOf('<')) + log.substr(log.indexOf('>') + 1);
            }

            return log.replaceAll('darkslategray', 'dark green');
        }
    }

    isCurrentPlayer(player) {
        return this.G && this.G.currentPlayers.includes(player);
    }

    canBuyFactory(color) {
        return (
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves &&
            this.G.players[this.player!].availableMoves![MoveName.BuyFactory] &&
            this.G.players[this.player!].availableMoves![MoveName.BuyFactory]!.indexOf(color) != -1
        );
    }

    canBuyWarehouse() {
        return (
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves &&
            this.G.players[this.player!].availableMoves![MoveName.BuyWarehouse]
        );
    }

    canProduce(color) {
        return (
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves &&
            this.G.players[this.player!].availableMoves![MoveName.Produce] &&
            this.G.players[this.player!].availableMoves![MoveName.Produce]!.indexOf(color) != -1
        );
    }

    canGetLoan() {
        return (
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves &&
            this.G.players[this.player!].availableMoves![MoveName.GetLoan]
        );
    }

    canPayLoan() {
        return (
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves &&
            this.G.players[this.player!].availableMoves![MoveName.PayLoan]
        );
    }

    canSail() {
        return (
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves &&
            this.G.players[this.player!].availableMoves![MoveName.Sail]
        );
    }

    canArrangeFactory() {
        return (
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves &&
            this.G.players[this.player!].availableMoves![MoveName.ArrangeFactory]
        );
    }

    canArrangeWarehouse() {
        return (
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves &&
            this.G.players[this.player!].availableMoves![MoveName.ArrangeWarehouse]
        );
    }

    canBuyFromPlayerFactory(otherPlayer) {
        if (
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves &&
            this.G.players[this.player!].availableMoves![MoveName.BuyFromFactory]
        ) {
            const buyable = this.G.players[this.player!].availableMoves![MoveName.BuyFromFactory]!.map(
                (c) => c.piece.id
            );
            const playerContainers = otherPlayer.containersOnFactoryStore.map((c) => c.piece.id);
            return buyable.some((id) => playerContainers.indexOf(id) !== -1);
        }

        return false;
    }

    canBuyFromPlayerWarehouse(otherPlayer) {
        if (
            this.G &&
            this.G.currentPlayers.includes(this.player!) &&
            this.G.players[this.player!] &&
            this.G.players[this.player!].availableMoves &&
            this.G.players[this.player!].availableMoves![MoveName.BuyFromWarehouse]
        ) {
            const buyable = this.G.players[this.player!].availableMoves![MoveName.BuyFromWarehouse]!.map(
                (c) => c.piece.id
            );
            const playerContainers = otherPlayer.containersOnWarehouseStore.map((c) => c.piece.id);
            return buyable.some((id) => playerContainers.indexOf(id) !== -1);
        }

        return false;
    }

    isDragging(pieceType) {
        return (
            this.ui &&
            (this.ui.dragged || this.ui.selected) != null &&
            (this.ui.dragged || this.ui.selected)?.pieceType == pieceType
        );
    }

    draggedContainerType() {
        if (
            this.ui &&
            (this.ui.dragged || this.ui.selected) != null &&
            (this.ui.dragged || this.ui.selected)?.pieceType == 'container'
        ) {
            const container = (this.ui.dragged || this.ui.selected) as Container;

            if (container.owner == this.player) {
                if (container.state == ContainerState.OnFactoryStore) {
                    return 'ownFactoryContainer';
                } else if (container.state == ContainerState.OnWarehouseStore) {
                    return 'ownWarehouseContainer';
                }
            } else {
                if (container.state == ContainerState.OnBoard) {
                    return 'boardContainer';
                } else if (container.state == ContainerState.OnFactoryStore) {
                    return 'factoryContainer';
                } else if (container.state == ContainerState.OnWarehouseStore) {
                    return 'warehouseContainer';
                }
            }
        }

        return null;
    }

    get logReversed() {
        let logReversed: string[] = [];
        if (this.G && this.G.log) {
            journalOrder(this.G.log).forEach((log) => {
                if (log.type == 'phase') {
                    logReversed.push('New phase: ' + log.phase);
                } else if (log.type == 'event') {
                    if (log.event.name == GameEventName.Upkeep) {
                        const bankWin = offshoreWinJournal(log.event.interest, this.G!);
                        logReversed.push(
                            (bankWin === undefined ? 'New event: ' : '') +
                                journalPieces(
                                    bankWin ?? log.event.interest,
                                    this.preferences.colorBlind,
                                    this.playerColors
                                )
                        );
                    } else {
                        logReversed.push('New event: ' + log.event.name);
                    }
                } else if (log.type == 'move') {
                    const bankMessage = offshoreJournal(log, this.G!, true, this.preferences.colorBlind);
                    logReversed.push(
                        journalPieces(bankMessage || log.pretty, this.preferences.colorBlind, this.playerColors)
                    );
                }
            });

            logReversed.reverse();
        }

        return logReversed;
    }

    get logReversedSimple() {
        let logReversed: string[] = [];
        if (this.G && this.G.log) {
            journalOrder(this.G.log).forEach((log) => {
                if (log.type == 'phase') {
                    logReversed.push('New phase: ' + log.phase);
                } else if (log.type == 'event') {
                    if (log.event.name == GameEventName.Upkeep) {
                        logReversed.push(
                            offshoreWinJournal(log.event.interest, this.G!, false) ?? 'New event: ' + log.event.interest
                        );
                    } else {
                        logReversed.push('New event: ' + log.event.name);
                    }
                } else if (log.type == 'move') {
                    logReversed.push(
                        offshoreJournal(log, this.G!) || log.simple.replaceAll('darkslategray', 'dark green')
                    );
                }
            });

            logReversed.reverse();
        }

        return logReversed;
    }

    @Watch('G.log')
    onLogChanged() {
        this.emitter.emit('replaceLog', [...this.logReversedSimple].reverse());
    }

    getCurrentPlayerMoves() {
        if (!this.canMove) return [];

        return this.G!.players[this.player!].availableMoves!;
    }

    getFinalScoreHTML(player, i) {
        let str = player.finalScoreBreakdown ? player.finalScoreBreakdown[i] : '0';

        str = str.replace(/brown|darkslategray|orange|tan|white/g, (color: string) => this.colorBadge(color));

        return str;
    }
}
</script>
<style lang="scss">
.game.color-blind .player-board-marker {
    width: 16px;
    height: 16px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font: bold 11px Arial, sans-serif;
    color: #172d34;
    background: white;
    border: 1px solid #172d34;
}

.game {
    background-color: #dce9e6;
    display: flex;
    align-items: center;
    flex-direction: column;
}

.statusBar {
    height: 40px;
    width: 100%;
    background-color: #203a45;
    color: #fff;
    text-align: center;
    line-height: 40px;
    font-size: 20px;
    display: flex;
    justify-content: space-between;
    padding: 0 18px;
    box-sizing: border-box;
    font-family: system-ui;
}

#scene {
    width: 100%;
    height: auto;
    aspect-ratio: 1250 / 650;
    display: block;
    flex-shrink: 0;
}

body,
html {
    background: #dce9e6;
    color: #203a45;
    --bg-panel: #e5eeea;
    --text: #203a45;
    height: 100%;
    width: 100%;
    margin: 0;
    padding: 0;
}

text {
    font-family: 'Arial';
    pointer-events: none;
    dominant-baseline: central;

    -webkit-user-select: none;
    -moz-user-select: none;
    -ms-user-select: none;
    user-select: none;
}

.piece {
    &:not(.dragging) {
        transition: transform 0.8s ease-in-out;
    }

    &.canDrag {
        cursor: pointer;

        &:hover {
            & > circle,
            & > rect,
            & > path {
                stroke: white;
            }
        }
    }
}

.button {
    &[data-board-control]:focus-visible {
        outline: 2px solid black;
        outline-offset: 3px;
    }

    &.enabled {
        cursor: pointer;

        &:hover {
            rect {
                fill: silver;
                stroke: white;
            }

            circle {
                fill: silver;
                stroke: white;
            }

            line {
                stroke: white;
            }

            image {
                filter: invert(1);
            }

            text {
                fill: white;
            }
        }
    }

    &:not(.enabled) {
        rect {
            stroke: silver;
        }

        circle {
            stroke: silver;
        }

        line {
            stroke: silver;
        }

        image {
            filter: invert(0.75);
        }

        text {
            fill: silver;
        }
    }
}

.modal {
    display: none; /* Hidden by default */
    position: fixed; /* Stay in place */
    z-index: 1000;
    box-sizing: border-box;
    padding: clamp(8px, 4vh, 32px) 8px;
    left: 0;
    top: 0;
    width: 100%; /* Full width */
    height: 100%; /* Full height */
    overflow: auto; /* Enable scroll if needed */
    touch-action: auto;
    background-color: rgba(0, 0, 0, 0.4); /* Black w/ opacity */

    &.visible {
        display: block;
    }
}

.modal-content {
    border-radius: 5px;
    background-color: #fefefe;
    // Explicit text color: the platform's dark mode sets a light text color on the
    // page, which would render white-on-light here (the modal keeps its own light
    // backgrounds). Like the rest of the viewer, use fixed colors for both themes.
    color: #212121;
    margin: auto;
    box-sizing: border-box;
    width: max-content;
    max-width: 100%;
    padding: 10px 20px 20px 20px;
    border: 1px solid #888;
    position: relative;
}

.modal-log {
    max-height: calc(100% - 42px);
    overflow: auto;
    border: 1px solid black;
}

.log-line {
    padding: 5px;

    &:nth-last-child(even) {
        background: #ccc;
    }

    &:nth-last-child(odd) {
        background: #fff;
    }
}

.modal-title {
    font-size: 28px;
    font-weight: bold;
    text-align: center;
    margin-bottom: 10px;
}

.close {
    color: #aaaaaa;
    float: right;
    font-size: 28px;
    font-weight: bold;
}

.close:hover,
.close:focus {
    color: #000;
    text-decoration: none;
    cursor: pointer;
}

.final-score-table {
    margin: auto;
    border: 1px solid black;

    tr {
        td,
        th {
            border: 1px solid black;
            text-align: center;
            overflow: hidden;
            text-overflow: ellipsis;

            div {
                width: 120px;
                line-height: 38px;
            }
        }

        td:first-child,
        th:first-child {
            div {
                width: 250px;
            }
        }
    }
}

.final-score-dialog {
    display: flex;
    flex-direction: column;
    max-height: 100%;
    padding: 0;
    overflow: hidden;
}

.final-score-header {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    padding: 4px 8px;

    .modal-title {
        flex: 1;
        min-width: 0;
        margin: 0;
        font-size: 24px;
    }

    .close {
        flex-shrink: 0;
        width: 44px;
        height: 44px;
        border: 0;
        background: transparent;
        color: #555;
        cursor: pointer;
    }
}

.final-score-scroll {
    min-height: 0;
    min-width: 0;
    overflow: auto;
    touch-action: auto;
    padding: 0 8px 8px;
}

.confirmButton {
    margin: 5px 15px;
}
</style>

<style>
.game .journal-and-chat.analysis .inline-game-log > summary {
    display: list-item;
}
.journal-and-chat.analysis {
    grid-template-columns: 1fr;
}
.journal-and-chat.analysis > .chat-host,
.journal-and-chat.analysis > .mobile-panel-tabs {
    display: none;
}
.journal-and-chat {
    display: grid;
    gap: 8px;
    margin-top: 8px;
    align-items: start;
}
.journal-and-chat > * {
    min-width: 0;
}
.journal-and-chat .bgs-game-chat {
    margin: 0;
}
.game .journal-and-chat > .inline-game-log,
.game .journal-and-chat .bgs-game-chat {
    border-radius: 0;
}
@media (min-width: 1000px) {
    .journal-and-chat {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .game .journal-and-chat > .inline-game-log {
        border-radius: 0 6px 6px 0;
    }
    .game .journal-and-chat .bgs-game-chat {
        border-radius: 3px 0 0 3px;
    }
}
.board-and-journal {
    width: 100%;
    min-width: 0;
}
</style>

<style>
.mobile-board-navigation,
.mobile-trade,
.container-actions {
    display: none;
}
.board-scroll {
    width: 100%;
    overflow-x: auto;
}
.piece.canDrag,
.loan.canDrag {
    touch-action: auto;
}
.container-actions {
    width: 100%;
    box-sizing: border-box;
    padding: 5px 10px 7px;
    background: #c6c6b8;
    border-bottom: 1px solid #7d9290;
    color: #203a45;
    font: 13px Arial, sans-serif;
    position: sticky;
    top: 0;
    z-index: 2;
}
.container-action-title {
    display: flex;
    gap: 7px;
    align-items: center;
    min-height: 28px;
}
.selected-container-colour {
    width: 22px;
    height: 12px;
    border: 1px solid #354a4c;
    border-radius: 1px;
    flex-shrink: 0;
    background-image: repeating-linear-gradient(90deg, transparent 0 4px, #203a4533 4px 5px) !important;
    box-shadow: inset 0 1px #ffffff70, inset 0 -2px #00000018;
}
.container-actions button,
.mobile-trade button {
    appearance: none;
    min-width: 36px;
    min-height: 32px;
    padding: 4px 11px;
    border: 1px solid #738784;
    border-radius: 2px;
    background: linear-gradient(#eef0e7, #d4d9cc);
    color: #203a45;
    font: bold 13px Arial, sans-serif;
    cursor: pointer;
    box-shadow: inset 0 1px #ffffffa0, 0 1px #203a4520;
}
.container-actions button:active,
.mobile-trade button:active {
    background: #afc4c0;
    box-shadow: inset 0 1px 2px #203a4540;
}
.container-actions button:focus-visible,
.mobile-board-navigation button:focus-visible,
.mobile-trade button:focus-visible {
    outline: 2px solid #1b6c87;
    outline-offset: 2px;
}
.container-action-title .selection-close {
    margin-left: auto;
    min-width: 28px;
    min-height: 28px;
    padding: 4px;
    border: 0;
    background: none;
    box-shadow: none;
}
.selection-close svg {
    width: 18px;
    height: 18px;
    display: block;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
}
.container-action-choices {
    display: flex;
    gap: 5px;
    flex-wrap: wrap;
}
@media (max-width: 700px) {
    .container-actions {
        display: block;
    }
    .mobile-trade {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        width: 100%;
        padding: 5px 10px;
        box-sizing: border-box;
        font: 12px Arial, sans-serif;
        color: #203a45;
        background: #c6c6b8;
        border-bottom: 1px solid #7d9290;
    }
    .mobile-trade-choices {
        display: flex;
        gap: 5px;
        flex-wrap: wrap;
    }
    .mobile-trade button {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 4px 8px;
    }
    .mobile-board-navigation {
        display: flex;
        overflow-x: auto;
        scrollbar-width: none;
        width: 100%;
        box-sizing: border-box;
        gap: 4px;
        padding: 4px 7px;
        background: #203a45;
        border-top: 1px solid #ffffff18;
        border-bottom: 1px solid #112d37;
    }
    .mobile-board-navigation::-webkit-scrollbar {
        display: none;
    }
    .mobile-board-navigation button {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        flex-shrink: 0;
        height: 32px;
        padding: 4px 8px;
        border: 1px solid #688487;
        border-radius: 2px;
        color: #e6eeea;
        background: #304e57;
        font: 12px Arial, sans-serif;
        cursor: pointer;
    }
    .mobile-board-navigation .player-board-tab {
        border-bottom: 3px solid var(--player-colour);
    }
    .player-board-marker {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--player-colour);
        box-shadow: 0 0 0 1px #00000040;
        flex-shrink: 0;
    }
    .player-board-name {
        max-width: 98px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .mobile-board-navigation .player-board-tab[aria-pressed='true'] {
        background: var(--player-colour);
        border-color: var(--player-colour);
        color: #102b35;
        font-weight: bold;
    }
    .player-board-tab[aria-pressed='true'] .player-board-marker {
        background: #102b35;
        box-shadow: none;
    }
    .board-scroll #scene {
        width: 1000px;
        max-width: none;
    }
    .statusBar {
        height: auto;
        min-height: 34px;
        gap: 8px;
        font-size: 13px;
        line-height: 1.4;
        align-items: center;
        padding: 6px 10px;
    }
    .statusBar span {
        text-align: right;
    }
}
</style>

<style>
.mobile-panel-tabs {
    display: none;
}
@media (max-width: 700px) {
    .journal-and-chat:has(.mobile-panel-tabs [role='tab']) {
        gap: 0;
    }
    .mobile-panel-tabs:has([role='tab']) {
        display: flex;
        background: #203a45;
        border: 1px solid #203a45;
        border-radius: 0;
    }
    .mobile-panel-tabs button {
        appearance: none;
        flex: 1;
        min-height: 34px;
        border: 0;
        border-bottom: 3px solid transparent;
        background: transparent;
        color: #dce9e6;
        font: 600 13px Arial, sans-serif;
        cursor: pointer;
    }
    .mobile-panel-tabs button[aria-selected='true'] {
        border-bottom-color: #8fd44a;
        background: #304e57;
        color: white;
    }
    .mobile-panel-tabs button:focus-visible {
        outline: 2px solid white;
        outline-offset: -3px;
    }
    .journal-and-chat[data-mobile-panel='journal'] > .chat-host,
    .journal-and-chat[data-mobile-panel='chat'] > .inline-game-log {
        display: none;
    }
    .journal-and-chat[data-mobile-panel] > .inline-game-log > summary,
    .journal-and-chat[data-mobile-panel] .bgs-game-chat > summary {
        display: none;
    }
    .journal-and-chat[data-mobile-panel] .inline-game-log,
    .journal-and-chat[data-mobile-panel] .bgs-game-chat {
        border-radius: 0;
        border-top: 0;
        margin: 0;
    }
}
</style>

<style scoped>
.bank-return-destination {
    cursor: pointer;
}
.bank-return-destination:hover,
.bank-return-destination:focus-visible {
    fill: #1b6c8755;
    stroke-width: 3;
    outline: none;
}
</style>
