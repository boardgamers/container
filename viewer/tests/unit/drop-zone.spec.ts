import DropZone from '@/components/DropZone.vue';
import Ship from '@/components/pieces/Ship.vue';
import { mount, shallowMount } from '@vue/test-utils';
import { expect } from 'chai';
import { EventEmitter } from 'events';
import Vue from 'vue';

describe('Drop zone cancellation', () => {
    it('buys a selected container when tapping the ship instead of selecting the ship', async () => {
        const communicator = new EventEmitter();
        const selected = { pieceType: 'container', canDrag: true };
        const ui = Vue.observable({ selected: selected as any, dragged: null as any });
        const drops: unknown[][] = [];
        communicator.on('pieceDrop', (...args) => drops.push(args));
        const wrapper = mount(Ship, {
            propsData: {
                pieceId: 'S0',
                targetState: { x: 0, y: 0, rotate: 0 },
                canDrag: true,
                containers: [],
                owner: 0,
                ownerName: 'Buyer',
                position: 'playerHarbor12',
            },
            provide: {
                communicator,
                ui,
                __reactiveInject__: { preferences: { colorBlind: false, disableHelp: false }, player: 0 },
            },
        });
        await Vue.nextTick(); // Draggable installs its pointer listeners after mounting.
        const ship = wrapper.element as any;
        ship.hasPointerCapture = () => false;
        const zone = wrapper.findComponent(DropZone).element;
        const pointer = (type: string) => {
            const event = new Event(type, { bubbles: true });
            Object.assign(event, {
                pointerId: 1,
                pointerType: 'touch',
                isPrimary: true,
                button: 0,
                clientX: 0,
                clientY: 0,
            });
            zone.dispatchEvent(event);
        };
        pointer('pointerdown');
        pointer('pointerup');
        zone.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(drops).to.have.length(1);
        expect(drops[0][0]).to.equal(selected);
        expect(drops[0][1]).to.deep.equal({ type: 'ship' });
        expect(ui.selected).to.equal(null);

        // A normal tap, with no selected cargo, must still select the ship for sailing.
        pointer('pointerdown');
        pointer('pointerup');
        expect(ui.selected).to.equal(wrapper.vm);
        wrapper.destroy();
    });

    it('clears a pending drop without executing it, and removes its listener on teardown', () => {
        const communicator = new EventEmitter();
        let drops = 0;
        communicator.on('pieceDrop', () => drops++);
        const wrapper = shallowMount(DropZone, {
            propsData: { width: 40, height: 40, accepts: 'container' },
            provide: {
                communicator,
                ui: { dragged: null, selected: null },
                __reactiveInject__: { preferences: {}, player: 0 },
            },
        });
        (wrapper.vm as any).overlapping = true;
        communicator.emit('draggedPosChanged', { pieceType: 'container', dragCancelled: true });
        expect(drops).to.equal(0);
        expect((wrapper.vm as any).overlapping).to.equal(false);
        expect(communicator.listenerCount('dragCancelled')).to.equal(0);
        wrapper.destroy();
        expect(communicator.listenerCount('draggedPosChanged')).to.equal(0);
    });
});
